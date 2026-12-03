/* Line icons for CHROME ONLY (back, close, sound, menu...). Anything that is a
   thing in the world (a good, a coin, a place, a person) uses painted art from
   /assets, never an icon from here and never an emoji. */
import React from "react";

type P = { size?: number; className?: string };

const base = (size: number | undefined, className: string | undefined) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 2.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  className, "aria-hidden": true,
});

export const Icon = {
  back: ({ size, className }: P) => <svg {...base(size, className)}><path d="M15 5l-7 7 7 7" /></svg>,
  close: ({ size, className }: P) => <svg {...base(size, className)}><path d="M6 6l12 12M18 6L6 18" /></svg>,
  menu: ({ size, className }: P) => <svg {...base(size, className)}><path d="M4 7h16M4 12h16M4 17h16" /></svg>,
  check: ({ size, className }: P) => <svg {...base(size, className)}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  plus: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={3}><path d="M12 5v14M5 12h14" /></svg>,
  minus: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={3}><path d="M5 12h14" /></svg>,
  chevron: ({ size, className }: P) => <svg {...base(size, className)}><path d="M9 5l7 7-7 7" /></svg>,
  lock: ({ size, className }: P) => <svg {...base(size, className)}><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>,
  soundOn: ({ size, className }: P) => <svg {...base(size, className)}><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" fill="currentColor" stroke="none" /><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" /></svg>,
  soundOff: ({ size, className }: P) => <svg {...base(size, className)}><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" fill="currentColor" stroke="none" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></svg>,
  globe: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17" /></svg>,
  door: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><path d="M14 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 8l-4 4 4 4M6 12h9" /></svg>,
  wrench: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><path d="M14.5 6.5a4 4 0 005 5L11 20a2.1 2.1 0 01-3-3l8.5-8.5a4 4 0 01-2-2z" /></svg>,
  help: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17v.2" /></svg>,
  eye: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>,
  clock: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l2.5 2M9.5 3h5" /></svg>,
  up: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={3}><path d="M12 19V6M6 11l6-6 6 6" /></svg>,
  down: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={3}><path d="M12 5v13M6 13l6 6 6-6" /></svg>,
  refresh: ({ size, className }: P) => <svg {...base(size, className)} strokeWidth={2.2}><path d="M19 12a7 7 0 11-2.2-5.1M19 4v4h-4" /></svg>,
};

export type IconName = keyof typeof Icon;
