// Where the screenshot audit (e2e/shots/screenshots.spec.js) writes its PNGs.
// String.raw: in a plain '...' literal "\t18" becomes a TAB and "\I", "\_", "\s" lose their backslash.
export const DEFAULT_OUT = String.raw`G:\ITSC\_runs\shots\t18-ui-audit`;
export const shotsDir = (env = process.env) => env.SHOTS_DIR ?? DEFAULT_OUT;
