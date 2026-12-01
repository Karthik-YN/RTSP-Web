from __future__ import annotations

import mimetypes
from pathlib import PurePosixPath

from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from sqlalchemy import String, cast, func, select
from starlette.requests import ClientDisconnect

from ..models import Analytics, AnalyticsSlot, Stream, Video
from ..schemas import ScanOut, UploadCheckIn, UploadCheckOut, VideoOut
from ..services.auth import User
from pydantic import BaseModel

from ..services import naming, naming_db
from ..services import compatibility
from ..services.converter import browser_playback, convert_reasons, is_copy, target_rel
from ..services.agent import describe_agent
from ..services.auth import client_ip, uploader_label
from ..services.shape import video_shape
from ..services.ffprobe_service import ProbeError
from ..services.file_manager import LibraryError
from .deps import Context, current_user, get_ctx, require_admin, require_operator

router = APIRouter(prefix="/api/videos", tags=["videos"])


def _copies_720p(s) -> dict[str, int]:
    """rel_path -> id of every ready converted copy ("x (720p).mp4" or, for convention names, "x_720p.mp4")."""
    rows = s.execute(select(Video.rel_path, Video.id).where(Video.status == "READY")).all()
    return {rel: vid for rel, vid in rows if is_copy(rel)}


def video_out(v: Video, streams_using: int = 0, converter=None, copies: dict[str, int] | None = None,
              links: dict[int, list[dict]] | None = None, admins: set[str] | None = None) -> VideoOut:
    playable, note = browser_playback(v)
    job = converter.active_for(v.id) if converter is not None else None
    return VideoOut(
        id=v.id, rel_path=v.rel_path, filename=PurePosixPath(v.rel_path).name, size_bytes=v.size_bytes,
        status=v.status, error=v.error, container=v.container, duration_s=v.duration_s, width=v.width,
        height=v.height, fps=v.fps, fps_text=v.fps_text, is_vfr=bool(v.is_vfr), video_codec=v.video_codec,
        video_profile=v.video_profile, pix_fmt=v.pix_fmt, bit_depth=v.bit_depth, audio_codec=v.audio_codec,
        bitrate_bps=v.bitrate_bps, keyframe_interval_s=v.keyframe_interval_s, b_frames=compatibility.b_frames(v.probe_json), quick_hash=v.quick_hash,
        compat_mode=v.compat_mode,
        compat_reasons=v.compat_reasons or [], compat_warnings=v.compat_warnings or [],
        thumbnail_url=f"/api/videos/{v.id}/thumbnail?h={v.quick_hash[:8]}" if v.thumbnail else None,
        streams_using=streams_using, created_at=v.created_at, updated_at=v.updated_at, last_seen_at=v.last_seen_at,
        browser_playable=playable, browser_note=note, convert_reasons=convert_reasons(v),
        converting=job.view() if job else None,
        **video_shape(v), copy_720p_id=(copies or {}).get(target_rel(v.rel_path, "720p")),
        copy_16x9_id=(copies or {}).get(target_rel(v.rel_path, "16x9")),
        uploaded_by=v.uploaded_by, uploader=uploader_label(v.uploaded_by, admins),
        uploaded_at=v.uploaded_at, uploaded_from=v.uploaded_from,
        uploaded_device=describe_agent(v.uploaded_agent),
        analytics=(links or {}).get(v.id, []),
        name_parts=_parts(v.rel_path), original_name=v.original_name, previous_names=v.previous_names or [],
    )


def _parts(rel_path: str) -> dict | None:
    p = naming.parse(PurePosixPath(rel_path).name)
    return None if p is None else {"what": p.what, "where": p.where, "nn": p.nn, "tags": p.tags}


def video_links(s) -> dict[int, list[dict]]:
    """video_id -> the analytics it is in ({id, name, slot_id}), for the library."""
    out: dict[int, list[dict]] = {}
    q = (select(AnalyticsSlot.video_id, AnalyticsSlot.id, Analytics.id, Analytics.name)
         .join(Analytics, Analytics.id == AnalyticsSlot.analytics_id)
         .where(AnalyticsSlot.video_id.is_not(None)).order_by(Analytics.name))
    for vid, sid, aid, name in s.execute(q):
        out.setdefault(vid, []).append({"id": aid, "name": name, "slot_id": sid})
    return out


def _origin(request: Request, original_name: str | None = None) -> dict:
    """Where an upload came from: client IP (proxy headers trusted only from loopback), browser, original name."""
    return {"ip": client_ip(request), "agent": request.headers.get("user-agent", ""), "original_name": original_name}


def _get(ctx: Context, video_id: int) -> Video:
    with ctx.db.session() as s:
        v = s.get(Video, video_id)
    if v is None:
        raise HTTPException(404, f"Video {video_id} not found.")
    return v


@router.get("", response_model=list[VideoOut])
def list_videos(search: str | None = Query(default=None, max_length=200),
                status: str | None = Query(default=None), include_missing: bool = False,
                ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    with ctx.db.session() as s:
        q = select(Video).order_by(Video.rel_path)
        if search:
            # previous_names is JSON: compare its text (a JSON-typed bind would quote the pattern)
            q = q.where(Video.rel_path.ilike(f"%{search}%") | cast(Video.previous_names, String).ilike(f"%{search}%")
                        | Video.original_name.ilike(f"%{search}%"))
        if status:
            q = q.where(Video.status == status.upper())
        elif not include_missing:
            q = q.where(Video.status != "MISSING")
        videos = list(s.scalars(q))
        usage = dict(s.execute(select(Stream.video_id, func.count()).group_by(Stream.video_id)).all())
        copies = _copies_720p(s)
        links = video_links(s)
    admins = ctx.users.admin_names()
    return [video_out(v, usage.get(v.id, 0), ctx.library.converter, copies, links, admins) for v in videos]


@router.post("/refresh", response_model=ScanOut)
async def refresh(ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    """Rescan the library folder (files copied directly onto the server)."""
    return await ctx.library.scan()


@router.post("/upload/check", response_model=UploadCheckOut)
def upload_check(body: UploadCheckIn, ctx: Context = Depends(get_ctx), _: User = Depends(require_operator)):
    """Pre-flight: is there room for this upload? Called before sending bytes."""
    try:
        return ctx.library.upload_check(body.filename, body.size, body.quick_hash)
    except LibraryError as exc:
        raise HTTPException(exc.status_code, str(exc))


@router.post("/upload", response_model=VideoOut, status_code=201,
             openapi_extra={"requestBody": {"content": {"application/octet-stream": {
                 "schema": {"type": "string", "format": "binary"}}}, "required": True}})
async def upload(request: Request, filename: str = Query(..., max_length=512),
                 original_name: str | None = Query(default=None, max_length=512),
                 ctx: Context = Depends(get_ctx), user: User = Depends(require_operator)):
    """Upload a video as the raw request body (streamed to disk, never held in memory).

    Example: ``curl -u user:pass --data-binary @clip.mp4 "http://server/api/videos/upload?filename=clip.mp4"`` (POST; ``-T`` sends PUT and gets 405)
    """
    try:
        size = int(request.headers.get("content-length", "0"))
    except ValueError:
        size = 0
    try:
        video = await ctx.library.receive_upload(filename, size, request.stream(), user.username,
                                                 _origin(request, original_name))
    except ClientDisconnect:
        raise HTTPException(400, "Upload cancelled by the client; partial data was discarded.")
    except LibraryError as exc:
        if exc.details:
            raise HTTPException(exc.status_code, {"message": str(exc), **exc.details})
        raise HTTPException(exc.status_code, str(exc))
    return video_out(video, admins=ctx.users.admin_names())


def _lib_error(exc: LibraryError) -> HTTPException:
    return HTTPException(exc.status_code, {"message": str(exc), **exc.details} if exc.details else str(exc))


@router.post("/uploads", status_code=201)
def start_upload(body: UploadCheckIn, request: Request, ctx: Context = Depends(get_ctx),
                 user: User = Depends(require_operator)):
    """Start a resumable upload: reserves disk space, returns a session id and offset 0.

    Then ``PUT /api/videos/uploads/{id}?offset=N`` with the next bytes as the raw body.
    After a network failure, ``GET`` the session to learn the offset and continue.
    """
    try:
        return ctx.library.start_session(body.filename, body.size, user.username, _origin(request, body.original_name))
    except LibraryError as exc:
        raise _lib_error(exc)


@router.get("/uploads/{session_id}")
def upload_status(session_id: str, ctx: Context = Depends(get_ctx), _: User = Depends(require_operator)):
    try:
        return ctx.library.session_info(session_id)
    except LibraryError as exc:
        raise _lib_error(exc)


@router.put("/uploads/{session_id}")
async def upload_chunk(session_id: str, request: Request, offset: int = Query(ge=0), ctx: Context = Depends(get_ctx),
                       _: User = Depends(require_operator)):
    """Append bytes at ``offset``. Returns the session (more to send) or the finished video (201)."""
    try:
        result = await ctx.library.append_chunk(session_id, offset, request.stream())
    except ClientDisconnect:
        raise HTTPException(400, "Connection lost; ask for the offset and continue.")
    except LibraryError as exc:
        raise _lib_error(exc)
    if isinstance(result, Video):
        return Response(video_out(result, admins=ctx.users.admin_names()).model_dump_json(), status_code=201,
                        media_type="application/json")
    return result


@router.delete("/uploads/{session_id}", status_code=204)
def abort_upload(session_id: str, ctx: Context = Depends(get_ctx), _: User = Depends(require_operator)):
    ctx.library.abort_session(session_id)
    return Response(status_code=204)


@router.get("/conversions")
def list_conversions(ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    """Recent and running "Convert to H.264" jobs, newest first."""
    return ctx.library.converter.list()


@router.delete("/conversions/{job_id}")
async def cancel_conversion(job_id: str, ctx: Context = Depends(get_ctx), _: User = Depends(require_operator)):
    try:
        job = await ctx.library.converter.cancel(job_id)
    except LibraryError as exc:
        raise _lib_error(exc)
    return job.view()


class ConvertIn(BaseModel):
    profile: Literal["h264", "720p", "16x9"] = "h264"
    fit: Literal["blur", "pad", "crop"] = "blur"


@router.post("/{video_id}/convert", status_code=202)
async def convert_video(video_id: int, body: ConvertIn | None = Body(default=None),
                        ctx: Context = Depends(get_ctx), user: User = Depends(require_operator)):
    """Make a copy next to the original (which is kept). Runs in the background; follow it
    with ``GET /api/videos/conversions``.

    * ``h264`` (default): ``<name> (h264).mp4``, plays in every browser, streams without live
      transcoding, first picture within 2 s.
    * ``720p``: a 16:9 video at the standard size, ``<name> (720p).mp4``; "Standard" streams use it.
    * ``16x9``: any other shape fitted into the standard 16:9 frame, ``<name> (720p 16x9).mp4``,
      with ``fit`` = blur (blurred bars), pad (black bars) or crop (fill, cut the overflow).
    """
    body = body or ConvertIn()
    try:
        job = ctx.library.converter.start(video_id, user.username, body.profile, body.fit)
    except LibraryError as exc:
        raise _lib_error(exc)
    return job.view()


class ClipIn(BaseModel):
    segments: list[tuple[float, float]]
    name: str


@router.get("/{video_id}/clip-name")
def clip_name(video_id: int, ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    """A free file name (naming convention) for a new clip of this video."""
    v = _get(ctx, video_id)
    taken = naming_db.names_in_use(ctx.db) + [PurePosixPath(j.target).name for j in ctx.library.converter.jobs.values()
                                             if j.active]
    try:
        codes = naming_db.code_set(ctx.db) if ctx.library.naming_mode() == "enforce" else None
        return {"name": ctx.library.converter.clip_name(v, taken, codes)}
    except ValueError as exc:
        raise HTTPException(409, str(exc))


@router.post("/{video_id}/clip", status_code=202)
async def clip_video(video_id: int, body: ClipIn, ctx: Context = Depends(get_ctx),
                     user: User = Depends(require_operator)):
    """Cut ``segments`` ([start_s, end_s] pairs, in play order) out of a video and join them into a
    new library video ``name`` (re-encoded camera-style, no audio). Follow it with
    ``GET /api/videos/conversions``; ``result_video_id`` is the new video."""
    try:
        job = ctx.library.converter.start_clip(video_id, user.username, body.segments, body.name)
    except LibraryError as exc:
        raise _lib_error(exc)
    return job.view()


@router.delete("/{video_id}", status_code=200)
async def delete_video(video_id: int, ctx: Context = Depends(get_ctx), admin: User = Depends(require_admin)):
    """Admin: move a video to the library's .trash (purged after RTSPM_TRASH_DAYS). Refused while in use."""
    try:
        name = await ctx.library.delete_video(video_id, admin.username)
    except LibraryError as exc:
        raise _lib_error(exc)
    return {"message": f"Moved to .trash/{name}; it is purged after {ctx.settings.trash_days:g} days."}


@router.get("/{video_id}", response_model=VideoOut)
def get_video(video_id: int, ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    v = _get(ctx, video_id)
    with ctx.db.session() as s:
        n = s.scalar(select(func.count()).select_from(Stream).where(Stream.video_id == video_id)) or 0
        copies = _copies_720p(s)
        links = video_links(s)
    return video_out(v, n, ctx.library.converter, copies, links, ctx.users.admin_names())


@router.get("/{video_id}/thumbnail")
def thumbnail(video_id: int, ctx: Context = Depends(get_ctx), _: User = Depends(current_user)):
    v = _get(ctx, video_id)
    if not v.thumbnail:
        raise HTTPException(404, "No thumbnail available.")
    path = ctx.settings.thumbnail_path / v.thumbnail
    if not path.is_file():
        raise HTTPException(404, "No thumbnail available.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/{video_id}/file")
def video_file(video_id: int, download: bool = Query(default=False), ctx: Context = Depends(get_ctx),
               _: User = Depends(current_user)):
    """The video file itself: plays in the browser (HTTP Range, so seeking works) or,
    with ``?download=true``, is saved under its own name."""
    v = _get(ctx, video_id)
    try:
        path = ctx.library.lib.resolve(v.rel_path)
    except LibraryError as exc:
        raise _lib_error(exc)
    if not path.is_file():
        raise HTTPException(404, "The video file is missing on the server.")
    name = PurePosixPath(v.rel_path).name
    media = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media, filename=name,
                        content_disposition_type="attachment" if download else "inline",
                        headers={"Cache-Control": "private, max-age=3600"})


@router.get("/{video_id}/preview")
async def video_preview(video_id: int, start: float = Query(default=0, ge=0), ctx: Context = Depends(get_ctx),
                        _: User = Depends(current_user)):
    """A short H.264 clip (``RTSPM_PREVIEW_SECONDS``, up to 720p) from ``start`` seconds, for playing
    long videos in the browser. Made on first request (a few seconds), then cached.
    The clip's real start is in the ``X-Preview-Start`` header."""
    v = _get(ctx, video_id)
    if v.status != "READY":
        raise HTTPException(409, f"'{v.rel_path}' is not ready: {v.error or v.status}.")
    try:
        path, at = await ctx.library.previews.get(v, start)
    except LibraryError as exc:
        raise _lib_error(exc)
    return FileResponse(path, media_type="video/mp4", content_disposition_type="inline",
                        filename=f"{PurePosixPath(v.rel_path).stem} (preview).mp4",
                        headers={"Cache-Control": "private, max-age=3600", "X-Preview-Start": str(at)})


@router.get("/{video_id}/frame")
async def frame(video_id: int, t: float = Query(ge=0), ctx: Context = Depends(get_ctx),
                _: User = Depends(current_user)):
    """JPEG preview of the frame at ``t`` seconds (for the start-time slider)."""
    v = _get(ctx, video_id)
    if v.duration_s is not None and t > v.duration_s:
        raise HTTPException(422, "t is beyond the end of the video.")
    try:
        data = await ctx.library.frame(v, t)
    except (ProbeError, LibraryError) as exc:
        raise HTTPException(422, f"Could not extract a frame: {exc}")
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})
