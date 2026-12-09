import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  Environment,
  Lightformer,
  Sparkles,
  PerformanceMonitor,
} from '@react-three/drei'
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing'
import { useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { sceneState, reducedMotion } from './state'

// The INNOPRO hexagon "S" mark: five parallelograms, taken from innopro-mark.svg.
const POLYS = [
  [8, -265, 226, -140, 226, -10, 8, -135],
  [-228, -125, -112, -192, -112, 48, -228, -19],
  [-92, -115.6, 92, -9.4, 92, 115.6, -92, 9.4],
  [228, 125, 112, 192, 112, -48, 228, 19],
  [-8, 265, -226, 140, -226, 10, -8, 135],
]

function useMarkGeometry() {
  return useMemo(() => {
    const k = 1 / 265
    const shapes = POLYS.map((p) => {
      const s = new THREE.Shape()
      s.moveTo(p[0] * k, -p[1] * k)
      for (let i = 2; i < p.length; i += 2) s.lineTo(p[i] * k, -p[i + 1] * k)
      s.closePath()
      return s
    })
    const g = new THREE.ExtrudeGeometry(shapes, {
      depth: 0.38,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.03,
      bevelSegments: 3,
      curveSegments: 1,
    })
    g.center()
    g.computeVertexNormals()
    return g
  }, [])
}

const damp = THREE.MathUtils.damp

function Mark({ quality }) {
  const ref = useRef()
  const geo = useMarkGeometry()
  const { viewport } = useThree()
  const narrow = viewport.width < 5
  const cur = useRef({ x: 0, y: 0, z: 0, s: 0.0001, rx: 0, ry: 0, intro: 0 })

  useFrame((state, dt) => {
    const m = ref.current
    if (!m) return
    const c = cur.current
    const t = state.clock.elapsedTime
    const s = sceneState
    // intro: grow in once the loader has finished
    c.intro = damp(c.intro, s.ready ? 1 : 0, 2.2, dt)

    const tx = narrow ? s.x * 0.25 : s.x
    const ty = narrow ? s.y * 0.6 + 0.15 : s.y
    const baseScale = narrow ? 0.72 : 1
    c.x = damp(c.x, tx, 3, dt)
    c.y = damp(c.y, ty, 3, dt)
    c.z = damp(c.z, s.z, 3, dt)
    c.s = damp(c.s, s.scale * baseScale * c.intro, 3, dt)

    const spin = reducedMotion ? 0 : t * 0.22
    const px = reducedMotion ? 0 : state.pointer.x
    const py = reducedMotion ? 0 : state.pointer.y
    c.ry = damp(c.ry, s.rotY + px * 0.5 + s.velocity * 0.01, 2.5, dt)
    c.rx = damp(c.rx, s.rotX - py * 0.35, 2.5, dt)

    m.position.set(c.x, c.y + Math.sin(t * 0.8) * 0.06, c.z)
    m.rotation.set(c.rx + Math.sin(t * 0.4) * 0.1, c.ry + spin + (1 - c.intro) * 2.4, Math.sin(t * 0.3) * 0.05)
    m.scale.setScalar(Math.max(c.s, 0.0001))
  })

  return (
    <mesh ref={ref} geometry={geo}>
      <meshPhysicalMaterial
        transmission={1}
        roughness={0.06}
        thickness={1.1}
        ior={1.5}
        dispersion={quality === 'high' ? 4 : 0}
        color="#fffaf0"
        attenuationColor="#f0d9a6"
        attenuationDistance={2.2}
        clearcoat={1}
        clearcoatRoughness={0.05}
        specularIntensity={1}
        envMapIntensity={1.6}
      />
    </mesh>
  )
}

// Diagonal gold line work from the INNOPRO business card, placed behind the glass so it refracts.
function GoldLines() {
  const group = useRef()
  const bars = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        x: -7 + i * 1.05 + (i % 3) * 0.2,
        y: ((i * 37) % 7) / 7 - 0.5,
        z: -2.2 - (i % 4) * 0.9,
        len: 3 + ((i * 13) % 5),
        w: i % 4 === 0 ? 0.035 : 0.012,
        glow: i % 4 === 0 ? 1.25 : 0.35,
        speed: 0.15 + ((i * 7) % 5) * 0.05,
      })),
    []
  )
  useFrame((state, dt) => {
    if (!group.current) return
    const t = state.clock.elapsedTime
    group.current.children.forEach((m, i) => {
      const b = bars[i]
      m.position.y = b.y + (reducedMotion ? 0 : Math.sin(t * b.speed + i) * 0.6)
    })
    group.current.position.x = damp(group.current.position.x, -sceneState.x * 0.25, 2, dt)
  })
  return (
    <group ref={group} rotation={[0, 0, -Math.PI / 6]}>
      {bars.map((b, i) => (
        <mesh key={i} position={[b.x, b.y, b.z]}>
          <boxGeometry args={[b.w, b.len, b.w]} />
          <meshBasicMaterial color={new THREE.Color('#d6b574').multiplyScalar(b.glow)} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

// A soft warm light behind the glass, so the refraction has something bright to bend.
function BackGlow() {
  const ref = useRef()
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        toneMapped: false,
        uniforms: { uTime: { value: 0 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `
          varying vec2 vUv; uniform float uTime;
          void main(){
            vec2 p = vUv - 0.5;
            float d = length(p);
            float a = atan(p.y, p.x);
            float rays = 0.65 + 0.35 * sin(a * 6.0 + uTime * 0.4) * sin(a * 3.0 - uTime * 0.25);
            float core = smoothstep(0.5, 0.0, d);
            vec3 gold = mix(vec3(0.65,0.50,0.24), vec3(1.0,0.92,0.75), core * core);
            float alpha = pow(core, 2.6) * rays * 0.7;
            vec3 bg = vec3(0.0034, 0.0034, 0.0037);
            gl_FragColor = vec4(mix(bg, gold * (0.4 + core * 0.75), alpha), 1.0);
          }`,
      }),
    []
  )
  const cur = useRef({ x: 0, y: 0, o: 0 })
  useFrame((state, dt) => {
    mat.uniforms.uTime.value = state.clock.elapsedTime
    const c = cur.current
    c.x = damp(c.x, sceneState.x * 0.85, 2.5, dt)
    c.y = damp(c.y, sceneState.y * 0.85, 2.5, dt)
    c.o = damp(c.o, sceneState.ready ? 1 : 0, 1.5, dt)
    ref.current.position.set(c.x * 1.6, c.y * 1.6, -5)
    ref.current.scale.setScalar(6.5 * c.o * (0.6 + sceneState.scale * 0.4))
  })
  return (
    <mesh ref={ref} material={mat}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}

function Rig() {
  useFrame((state, dt) => {
    const cam = state.camera
    const px = reducedMotion ? 0 : state.pointer.x
    const py = reducedMotion ? 0 : state.pointer.y
    cam.position.x = damp(cam.position.x, px * 0.25, 2, dt)
    cam.position.y = damp(cam.position.y, py * 0.15, 2, dt)
    cam.lookAt(0, 0, 0)
  })
  return null
}

export default function Scene() {
  const [quality, setQuality] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'low' : 'high'
  )
  // Cap pixel ratio: the glass is rendered twice (transmission pass), so pixels are the main cost.
  const maxDpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.25 : 1) : 1
  const [dpr, setDpr] = useState(maxDpr)

  return (
    <Canvas
      className="webgl"
      dpr={dpr}
      camera={{ position: [0, 0, 6], fov: 35 }}
      gl={{ antialias: false, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.setClearColor('#0b0b0c')
      }}
    >
      <PerformanceMonitor
        flipflops={2}
        onDecline={() => {
          setDpr(0.85)
          setQuality('low')
        }}
      />
      <Rig />
      <GoldLines />
      <BackGlow />
      <Mark quality={quality} />
      <Sparkles count={36} scale={[12, 7, 4]} size={1.6} speed={reducedMotion ? 0 : 0.25} color="#e9d3a0" opacity={0.6} />

      <Environment resolution={128} frames={1}>
        <group rotation={[-Math.PI / 3, 0, 1]}>
          <Lightformer form="circle" intensity={8} color="#fff3d6" position={[0, 5, -9]} scale={2} />
          <Lightformer form="rect" intensity={5} color="#e9d3a0" position={[-5, 1, -1]} scale={[10, 1, 1]} />
          <Lightformer form="rect" intensity={5} color="#d6b574" position={[-5, -1, -1]} scale={[10, 1, 1]} />
          <Lightformer form="rect" intensity={4} color="#ffffff" position={[10, 1, 0]} scale={[10, 2, 1]} />
          <Lightformer form="ring" intensity={2} color="#a7813d" position={[4, 2, 6]} scale={3} />
        </group>
      </Environment>

      <EffectComposer multisampling={0} resolutionScale={0.75}>
        <Bloom mipmapBlur luminanceThreshold={0.9} intensity={0.9} radius={0.6} levels={5} />
        <Vignette eskil={false} offset={0.2} darkness={0.85} />
      </EffectComposer>
    </Canvas>
  )
}
