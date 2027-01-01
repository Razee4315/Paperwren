/**
 * How the canvas a page is drawn into is made: kept in ordinary memory.
 * pdf.js keeps its own layers there and draws soft masks (a web page's
 * shadows, printed to PDF) through them with a filter. Drawn from those
 * into a canvas on the graphics card, seven pages of large shadows ended
 * WebView2's graphics process, and every page on show went blank.
 */
export const PAGE_CANVAS: CanvasRenderingContext2DSettings = {
	willReadFrequently: true,
};
