import { presetName, presetPaths } from "@/lib/pptx/presets";
import type { SheetShape as Shape } from "@/lib/sheetShapes";
import type { CSSProperties } from "react";
import s from "./Sheet.module.css";

/** A plain box: its outline is drawn by the box itself. */
const ROUND: Record<string, (w: number, h: number, adj?: number) => string> = {
	rect: () => "0",
	roundRect: (w, h, adj = 16667) =>
		`${(Math.min(w, h) * Math.min(50000, adj)) / 100000}px`,
	ellipse: () => "50%",
};

/** The text boxes and shapes of one drawing on a sheet, `w` by `h` px:
 * on the grid, and on paper. */
export function SheetShapes({
	shapes,
	w,
	h,
	mediaUrls,
}: {
	shapes: Shape[];
	w: number;
	h: number;
	mediaUrls: string[];
}) {
	return (
		<>
			{shapes.map((shape, i) => (
				<OneShape
					key={i}
					shape={shape}
					w={shape.w * w}
					h={shape.h * h}
					src={shape.image === undefined ? "" : mediaUrls[shape.image]}
				/>
			))}
		</>
	);
}

function OneShape({
	shape,
	w,
	h,
	src,
}: { shape: Shape; w: number; h: number; src?: string }) {
	const { fill, line, paras, inset } = shape;
	const name = presetName(shape.geometry);
	const straight = /^(line|straightConnector1)$/.test(name);
	// An outline not known here is drawn as its box.
	const paths =
		ROUND[name] || !(fill || line)
			? null
			: straight
				? [{ d: `M0 0L${w} ${h}`, fill: false, stroke: true }]
				: presetPaths(name, w, h, shape.handles);
	const box: CSSProperties = {
		left: `${shape.x * 100}%`,
		top: `${shape.y * 100}%`,
		width: `${shape.w * 100}%`,
		height: `${shape.h * 100}%`,
		transform: shape.turned ? `rotate(${shape.turned}deg)` : undefined,
		...(paths
			? {}
			: {
					background: fill,
					border:
						line &&
						`${line.width}px ${line.dash ? "dashed" : "solid"} ${line.color}`,
					borderRadius: (ROUND[name] ?? ROUND.rect)(w, h, shape.handles.adj),
				}),
	};
	return (
		<div className={s.shape} style={box}>
			{src && <img src={src} alt="" draggable={false} />}
			{paths && (
				<svg
					viewBox={`0 0 ${Math.max(1, w)} ${Math.max(1, h)}`}
					preserveAspectRatio="none"
					aria-hidden="true"
					style={
						shape.flipH || shape.flipV
							? {
									transform: `scale(${shape.flipH ? -1 : 1}, ${shape.flipV ? -1 : 1})`,
								}
							: undefined
					}
				>
					{paths.map((p, i) => (
						<path
							key={i}
							d={p.d}
							fill={(p.fill && fill) || "none"}
							stroke={(p.stroke && line?.color) || "none"}
							strokeWidth={line?.width}
							strokeDasharray={
								line?.dash ? `${line.width * 4} ${line.width * 3}` : undefined
							}
						/>
					))}
				</svg>
			)}
			{paras.length > 0 && (
				<div
					className={s.shapeText}
					dir="auto"
					style={{
						justifyContent:
							shape.stand === "center"
								? "center"
								: shape.stand === "end"
									? "flex-end"
									: undefined,
						alignItems: shape.middle ? "center" : undefined,
						padding: inset.map((n) => `${Math.round(n)}px`).join(" "),
						whiteSpace: shape.wrap ? "pre-wrap" : "pre",
						writingMode: shape.upright ? "vertical-rl" : undefined,
					}}
				>
					{paras.map((para, i) => (
						<p key={i} dir="auto" style={{ textAlign: para.align }}>
							{para.bullet && `${para.bullet} `}
							{para.runs.map((run, j) => (
								<span
									key={j}
									style={{
										fontFamily: run.font
											? `'${run.font.replace(/[\\']/g, "")}', Calibri, Arial, sans-serif`
											: undefined,
										fontSize: run.size,
										fontWeight: run.bold ? 700 : undefined,
										fontStyle: run.italic ? "italic" : undefined,
										textDecoration:
											[
												run.underline && "underline",
												run.strike && "line-through",
											]
												.filter(Boolean)
												.join(" ") || undefined,
										color: run.color,
									}}
								>
									{run.text}
								</span>
							))}
							{/* An empty line keeps its height. */}
							{!para.runs.some((run) => run.text) && <br />}
						</p>
					))}
				</div>
			)}
		</div>
	);
}
