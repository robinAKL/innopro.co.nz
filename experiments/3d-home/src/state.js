// Shared, mutable state that the DOM (GSAP/Lenis) writes and the WebGL scene reads every frame.
export const sceneState = {
  x: 0, y: 0, z: 0,
  scale: 1,
  rotX: 0, rotY: 0,
  velocity: 0,
  ready: false,
}

export const reducedMotion =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
