import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// per-browser conveniences (remembered choices) must not leak from one test into the next
afterEach(() => { try { localStorage.clear(); } catch { /* no storage */ } });
