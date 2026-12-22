import { WrenShapes } from "@/ui/Art";
import s from "./Onboarding.module.css";

/**
 * The welcome's pictures: flat shapes in the theme's own colours, so
 * they follow the look picked on the last slide. They carry no words
 * but a file type's letters, which are the same in every language.
 */

const VIEW = "0 0 360 300";

/** A file type's letters on its colour, as on its icon. */
function Tag({
	letters,
	color,
	x = 0,
}: { letters: string; color: string; x?: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<rect
				x="10"
				y="12"
				width={14 + letters.length * 7}
				height="16"
				rx="4"
				fill={color}
			/>
			<text
				x={17 + letters.length * 3.5}
				y="23.6"
				textAnchor="middle"
				fontSize="10.5"
				fontWeight="800"
				fill="var(--on-format)"
			>
				{letters}
			</text>
		</g>
	);
}

/** One line of writing. */
const Line = ({
	x,
	y,
	w,
	fill = "var(--surface-3)",
}: { x: number; y: number; w: number; fill?: string }) => (
	<rect x={x} y={y} width={w} height="5" rx="2.5" fill={fill} />
);

const Paper = ({ w, h }: { w: number; h: number }) => (
	<rect
		width={w}
		height={h}
		rx="8"
		fill="var(--surface)"
		stroke="var(--line-strong)"
		strokeWidth="1.5"
	/>
);

/** A spreadsheet, a slide, a photo and a letter, out on the table, and
 * the wren on top of them. */
export function FilesScene() {
	return (
		<svg className={s.art} viewBox={VIEW} aria-hidden="true">
			<circle cx="180" cy="166" r="124" fill="var(--accent-soft)" />
			{/* The spreadsheet. */}
			<g transform="rotate(-9 86 180) translate(28 104)">
				<Paper w={122} h={152} />
				<Tag letters="XLS" color="var(--fmt-sheet)" />
				<rect
					x="10"
					y="40"
					width="102"
					height="15"
					rx="2"
					fill="var(--fmt-sheet)"
				/>
				<path
					d="M10 72 H112 M10 89 H112 M10 106 H112 M10 123 H112 M44 40 V140 M78 40 V140"
					stroke="var(--line-strong)"
					strokeWidth="1.5"
				/>
				<rect
					x="10"
					y="40"
					width="102"
					height="100"
					rx="2"
					fill="none"
					stroke="var(--line-strong)"
					strokeWidth="1.5"
				/>
			</g>
			{/* The slide. */}
			<g transform="rotate(8 270 150) translate(206 96)">
				<Paper w={136} h={100} />
				<Tag letters="PPT" color="var(--fmt-slides)" x={80} />
				<rect
					x="74"
					y="38"
					width="50"
					height="48"
					rx="4"
					fill="var(--surface-2)"
				/>
				<path
					d="M82 80 V66 M92 80 V56 M102 80 V62 M112 80 V48"
					stroke="var(--fmt-slides)"
					strokeWidth="6"
				/>
			</g>
			{/* The photo. */}
			<g transform="rotate(5 282 226) translate(242 192)">
				<Paper w={88} h={72} />
				<rect
					x="8"
					y="8"
					width="72"
					height="56"
					rx="4"
					fill="var(--surface-2)"
				/>
				<circle cx="62" cy="24" r="7" fill="var(--fmt-slides)" />
				<path
					d="M12 60 L32 30 L46 50 L54 40 L74 60 Z"
					fill="var(--fmt-image)"
				/>
			</g>
			{/* The letter, in front. */}
			<g transform="translate(116 92)">
				<Paper w={128} h={176} />
				<Tag letters="PDF" color="var(--fmt-pdf)" />
				<Line x={10} y={42} w={78} fill="var(--text-3)" />
				{[60, 72, 84].map((y, i) => (
					<Line key={y} x={10} y={y} w={i === 2 ? 74 : 108} />
				))}
				{[106, 118, 130, 142].map((y, i) => (
					<Line key={y} x={10} y={y} w={[108, 100, 108, 52][i]} />
				))}
			</g>
			<g transform="translate(134 6) scale(1.5)">
				<WrenShapes />
			</g>
		</svg>
	);
}

/** One page being worked on: caught between a scanner's corners, a line
 * highlighted, a note stuck to it, and the wren signing at the foot. */
export function WorkScene() {
	return (
		<svg className={s.art} viewBox={VIEW} aria-hidden="true">
			<circle cx="180" cy="158" r="124" fill="var(--accent-soft)" />
			<g transform="translate(84 22)">
				<Paper w={176} h={246} />
				<Line x={18} y={24} w={92} fill="var(--text-3)" />
				{[48, 62].map((y) => (
					<Line key={y} x={18} y={y} w={140} />
				))}
				{/* The highlighted line. */}
				<rect
					x="14"
					y="73"
					width="126"
					height="15"
					rx="3"
					fill="var(--highlight)"
				/>
				<Line x={18} y={78} w={118} fill="var(--text-3)" />
				{[94, 108, 122].map((y, i) => (
					<Line key={y} x={18} y={y} w={[140, 132, 84][i]} />
				))}
				{/* Ticked. */}
				<rect
					x="18"
					y="144"
					width="16"
					height="16"
					rx="4"
					fill="var(--accent)"
				/>
				<path
					d="M22 152 L25.2 155.4 L30.4 148.6"
					fill="none"
					stroke="var(--on-accent)"
					strokeWidth="2.4"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
				<Line x={42} y={149.5} w={74} />
				{/* The line to sign on, and the signature so far. */}
				<path d="M18 222 H146" stroke="var(--line-control)" strokeWidth="1.5" />
				<path
					d="M24 212 C32 186 42 182 41 196 C40 212 28 218 30 208 C33 196 50 200 55 206 C59 211 62 198 66 201 C70 204 68 211 74 207 C80 203 81 193 86 199 C90 205 84 213 92 208 C100 203 104 199 112 205 C117 209 121 207 126 204"
					fill="none"
					stroke="var(--accent)"
					strokeWidth="3"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</g>
			{/* The note. */}
			<g transform="rotate(-6 68 92) translate(38 66)">
				<rect
					width="62"
					height="52"
					rx="6"
					fill="var(--fmt-slides)"
					stroke="var(--surface)"
					strokeWidth="2"
				/>
				{[14, 25, 36].map((y, i) => (
					<Line
						key={y}
						x={10}
						y={y}
						w={i === 2 ? 24 : 42}
						fill="var(--on-format)"
					/>
				))}
			</g>
			{/* The scanner's corners. */}
			<path
				d="M72 34 V20 Q72 10 82 10 H96 M248 10 H262 Q272 10 272 20 V34 M96 280 H82 Q72 280 72 270 V256"
				fill="none"
				stroke="var(--accent)"
				strokeWidth="4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<rect
				x="60"
				y="289"
				width="280"
				height="3"
				rx="1.5"
				fill="var(--line-strong)"
			/>
			{/* The wren, turned to the page, its pen in its beak. */}
			<g transform="translate(346 177) scale(-1.9 1.9)">
				<WrenShapes />
			</g>
			<path
				d="M213 229 L240 206"
				stroke="var(--text)"
				strokeWidth="5"
				strokeLinecap="round"
			/>
			<path d="M210 231.6 L219 227.8 L214.4 222.6 Z" fill="var(--text)" />
		</svg>
	);
}
