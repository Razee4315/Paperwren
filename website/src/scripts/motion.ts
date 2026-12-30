/**
 * All scroll and load motion.
 * Nothing here runs with prefers-reduced-motion: the markup and CSS
 * already render every element in its final state.
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

const EXPO = "expo.out";
const $$ = <T extends Element = HTMLElement>(sel: string) =>
	Array.from(document.querySelectorAll<T>(sel));

if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
	document.documentElement.dataset.moving = "";
	smoothScroll();
	document.fonts.ready.then(() => {
		hero();
		headings();
		reveals();
		formatCards();
		scaleWindows();
		ScrollTrigger.refresh();
	});
}

/** Lenis on fine pointers only, driven by the GSAP ticker so there is
 * one animation loop. Touch devices keep native scrolling. */
function smoothScroll() {
	if (!matchMedia("(pointer: fine)").matches) return;
	const lenis = new Lenis({ lerp: 0.1, autoRaf: false });
	lenis.on("scroll", ScrollTrigger.update);
	gsap.ticker.add((t) => lenis.raf(t * 1000));
	gsap.ticker.lagSmoothing(0);
	// Let the browser move focus for skip links and keyboard navigation.
	for (const a of $$<HTMLAnchorElement>('a[href*="#"]:not(.skip)')) {
		a.addEventListener("click", (e) => {
			if (!e.detail || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
			const u = new URL(a.href);
			if (u.origin !== location.origin || u.pathname !== location.pathname || !u.hash) return;
			const target = document.getElementById(u.hash.slice(1));
			if (!target) return;
			e.preventDefault();
			lenis.scrollTo(target, { offset: -68, duration: 1.4 });
			history.pushState(null, "", u.hash);
		});
	}
}

/** Unmasked headings preserve the full letter shapes at every size. */
function hero() {
	const title = document.querySelector<HTMLElement>("[data-hero=title]");
	if (!title) return;
	gsap.set("[data-hero]", { visibility: "visible" });

	gsap
		.timeline({ defaults: { ease: EXPO, duration: 1.2 } })
		.from(title, { y: 18, duration: 1 })
		.from("[data-hero=kicker]", { y: 14, autoAlpha: 0 }, 0.1)
		.from("[data-hero=copy]", { y: 26, autoAlpha: 0 }, 0.5)
		.from("[data-hero=cta]", { autoAlpha: 0, stagger: 0.08 }, 0.4);
}

/** Gentle heading reveals without clipping glyphs. */
function headings() {
 for (const el of $$("[data-split]")) {
  gsap.from(el, { y: 24, opacity: 0, duration: .8, ease: EXPO,
   scrollTrigger: { trigger: el, start: "top 92%", once: true } });
 }
}

function reveals() {
	gsap.set("[data-reveal]", { autoAlpha: 0, y: 44 });
	ScrollTrigger.batch("[data-reveal]", {
		start: "top 90%",
		once: true,
		onEnter: (els) =>
			gsap.to(els, { autoAlpha: 1, y: 0, duration: 1.2, stagger: 0.09, ease: EXPO }),
	});
}

/** Grow the desktop preview as it reaches the middle of the screen. */
function scaleWindows() {
	for (const el of $$("[data-scale]")) {
		gsap.fromTo(
			el,
			{ scale: 0.88 },
			{
				scale: 1,
				ease: "none",
				scrollTrigger: { trigger: el, start: "top bottom", end: "center 55%", scrub: true },
			},
		);
	}
}

/** Start level, then fan the complete phones and captions as the row passes. */
function formatCards() {
 const cards = $$("[data-format-card]");
 const mm = gsap.matchMedia();
 mm.add("(min-width: 861px)", () => {
  cards.forEach((card, i) => {
   gsap.fromTo(card, { y: 0, rotation: 0, scale: 1 }, {
    y: i % 2 ? 28 : -38, rotation: [-3, 2, -2, 3][i], scale: .96, ease: "none",
    scrollTrigger: { trigger: ".phones", start: "top 48%", end: "bottom 25%", scrub: .8 },
   });
  });
 });
}
