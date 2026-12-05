/**
 * The inks a reader writes with, in one place: Fill & sign, the
 * signature and stamp pads, Mark up's pens and Notes. A page is paper,
 * whatever the theme, so these are not theme colours.
 */

/** A ballpoint's blue: Fill & sign's ink unless the reader picks black. */
export const BLUE_INK = "#1a3c8c";
/** A soft black, as a pen writes, rather than #000000. */
export const BLACK_INK = "#111111";

/** Fill & sign's two inks, for everything added to a page. */
export const INKS = { blue: BLUE_INK, black: BLACK_INK } as const;
export type Ink = keyof typeof INKS;

/** Mark up's and Notes' pens: black, blue, red and green. */
export const PEN_INKS = [BLACK_INK, BLUE_INK, "#c0392b", "#1f8a4c"];
