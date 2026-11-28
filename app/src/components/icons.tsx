// Inline icons: 24px grid, 1.75 stroke, currentColor. Decorative unless given a title.

const P = { fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round" } as const;
type I = { title?: string };
const svg = (title: string | undefined, children: preact.ComponentChildren) => (
  <svg viewBox="0 0 24 24" aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined} {...P}>
    {title && <title>{title}</title>}
    {children}
  </svg>
);

export const Mark = () => (
  <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="6" fill="var(--ledger)" />
    <path d="M8 24h4v-4h4v-4h4v-4h4" fill="none" stroke="var(--on-ledger)" stroke-width="2.5" stroke-linecap="square" />
  </svg>
);
export const IScore = ({ title }: I) => svg(title, <path d="M4 20h4v-4h4v-4h4V8h4" />);
export const IPool = ({ title }: I) =>
  svg(
    title,
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M4 12h16" />
    </>,
  );
export const IRun = ({ title }: I) =>
  svg(
    title,
    <>
      <circle cx="6" cy="6" r="2" />
      <circle cx="6" cy="18" r="2" />
      <path d="M6 8v8M10 6h10M10 18h10M10 12h7" />
    </>,
  );
export const IBorrow = ({ title }: I) =>
  svg(
    title,
    <>
      <path d="M12 4v12M7 11l5 5 5-5" />
      <path d="M5 20h14" />
    </>,
  );
export const ILend = ({ title }: I) =>
  svg(
    title,
    <>
      <path d="M12 20V8M7 13l5-5 5 5" />
      <path d="M5 4h14" />
    </>,
  );
export const ICheck = ({ title }: I) =>
  svg(
    title,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.5 2.5L16 9.5" />
    </>,
  );
export const ILock = ({ title }: I) =>
  svg(
    title,
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>,
  );
export const IDash = ({ title }: I) =>
  svg(
    title,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </>,
  );
export const IExternal = ({ title }: I) => svg(title, <path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" />);
export const ICopy = ({ title }: I) =>
  svg(
    title,
    <>
      <rect x="8" y="8" width="11" height="11" rx="2" />
      <path d="M16 8V6a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2" />
    </>,
  );
