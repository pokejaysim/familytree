import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Graph } from '../lib/graph'
import type { Person } from '../lib/types'
import { fullName, lifespan } from '../lib/dates'
import { foundersOf } from '../lib/kin'
import { TINTS, type LayoutInfo, type TreeCanvasHandle } from './TreeCanvas'

/**
 * The 3D view of the map (loaded only when someone picks "3D tree"): the family as a tree you can turn and zoom.
 * The founders sit low on the trunk, and each generation sits on a higher, wider ring of branches, so the youngest
 * are at the crown. Each person is a label that always faces the viewer (a disc in their generation's tint, initials,
 * name and years), couples sit side by side, and the line from the founders to the visitor ("You") and to the selected
 * person is drawn in brass. Selecting someone opens the same PersonSpotlight card as the map, from ChartPage.
 *
 * It draws the founders' line: everyone descended from them and their partners. As on the map, a person with several
 * partners shows the one whose family has children; a spouse's own parents stay on the map and their profile.
 */

interface Node3 { id: string; a: Person; b: Person | null; gen: number; kids: Node3[]; par: Node3 | null; wt: number; ang: number; c: THREE.Vector3 }

/** The founders' tree as couple nodes (blood relative + one partner), children in birth order. */
function buildTree3D(graph: Graph): Node3 | null {
  const [founder] = foundersOf(graph)
  if (!founder) return null
  const seen = new Set<string>()
  const kidsOf = (fid: string) => graph.childrenOfFamily.get(fid)?.length ?? 0
  const build = (p: Person, gen: number, par: Node3 | null): Node3 => {
    seen.add(p.id)
    const fams = [...(graph.familiesOfParent.get(p.id) ?? [])].sort((x, y) => kidsOf(y.id) - kidsOf(x.id))
    const b = fams.map((f) => graph.partnerOf(f, p.id)).find((q) => q && !seen.has(q.id)) ?? null
    if (b) seen.add(b.id)
    const n: Node3 = { id: p.id, a: p, b, gen, kids: [], par, wt: 0, ang: 0, c: new THREE.Vector3() }
    const kids = fams.flatMap((f) => graph.childrenOfFamily.get(f.id) ?? [])
      .sort((x, y) => (x.birth_date_sort ?? '9999').localeCompare(y.birth_date_sort ?? '9999'))
    for (const k of kids) if (!seen.has(k.id)) n.kids.push(build(k, gen + 1, n))
    return n
  }
  return build(founder, 0, null)
}

const UNIT = 2.1 // world units per label: how far apart neighbours on a ring must be
const RISE = 2.6 // height between generations
const BASE = 3.4 // height of the founders, at the top of the trunk
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** Places every couple: angle shared out by how much room each branch needs, ring radius wide enough that labels never overlap. */
function layout3D(root: Node3) {
  const nodes: Node3[] = []
  const walk = (n: Node3) => { nodes.push(n); n.kids.forEach(walk) }
  walk(root)
  const weight = (n: Node3): number => (n.wt = Math.max(n.b ? 2 : 1, n.kids.reduce((s, k) => s + weight(k), 0)))
  const W = weight(root)
  const share = (n: Node3, a0: number, a1: number) => {
    n.ang = (a0 + a1) / 2
    const tot = n.kids.reduce((s, k) => s + k.wt, 0)
    let a = a0
    for (const k of n.kids) { const span = ((a1 - a0) * k.wt) / tot; share(k, a, a + span); a += span }
  }
  share(root, -Math.PI * 0.62, Math.PI * 1.38)
  const gens = Math.max(...nodes.map((n) => n.gen)) + 1
  const R = [0]
  for (let g = 1; g < gens; g++) {
    const need = Math.max(...nodes.filter((n) => n.gen === g).map((n) => (n.b ? 2 : 1) / n.wt))
    R[g] = Math.max(g * 3.6, R[g - 1] + 2.2, (need * W * UNIT) / (2 * Math.PI))
  }
  const pos = new Map<string, THREE.Vector3>()
  for (const n of nodes) {
    n.c.set(R[n.gen] * Math.cos(n.ang), BASE + n.gen * RISE, R[n.gen] * Math.sin(n.ang))
    const t = n.gen ? new THREE.Vector3(-Math.sin(n.ang), 0, Math.cos(n.ang)) : new THREE.Vector3(1, 0, 0)
    const off = n.gen ? UNIT / 2 : 1.25
    if (n.b) { pos.set(n.a.id, n.c.clone().addScaledVector(t, -off)); pos.set(n.b.id, n.c.clone().addScaledVector(t, off)) } else pos.set(n.a.id, n.c.clone())
  }
  return { nodes, pos, R, gens, people: pos.size }
}

export default function TreeCanvas3D({ graph, selectedId, meId = null, onSelect, handleRef, onLayout, onFail, onMissing }: {
  graph: Graph
  selectedId: string | null
  meId?: string | null
  onSelect: (id: string | null) => void
  handleRef: React.MutableRefObject<TreeCanvasHandle | null>
  onLayout?: (info: LayoutInfo) => void
  /** No WebGL on this device, or no founders to grow a tree from: ChartPage goes back to the map. */
  onFail: (reason: 'webgl' | 'empty') => void
  /** Someone who isn't on the founders' line (a spouse's parent, say) was asked for: ChartPage shows them on the map instead. */
  onMissing?: (personId: string) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneApi = useRef<{ mark: (id: string | null) => void } | null>(null)
  const selectRef = useRef(onSelect)
  const failRef = useRef(onFail)
  const missingRef = useRef(onMissing)
  const layoutRef = useRef(onLayout)
  const selRef = useRef(selectedId)
  useEffect(() => { selectRef.current = onSelect; failRef.current = onFail; layoutRef.current = onLayout; missingRef.current = onMissing })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const root = buildTree3D(graph)
    if (!root) { failRef.current('empty'); return }
    const { nodes, pos, R, gens, people } = layout3D(root)
    layoutRef.current?.({ generations: gens, people, collapsed: 0 })
    const nodeOf = new Map<string, Node3>()
    nodes.forEach((n) => { nodeOf.set(n.a.id, n); if (n.b) nodeOf.set(n.b.id, n) })
    const lineTo = (id: string | null) => { const out = new Set<string>(); let n = id ? nodeOf.get(id) : undefined; while (n) { out.add(n.id); n = n.par ?? undefined } return out }

    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { failRef.current('webgl'); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.domElement.className = 'block h-full w-full cursor-grab touch-none active:cursor-grabbing'
    renderer.domElement.setAttribute('aria-label', 'Family tree in 3D: drag to turn it, scroll or pinch to zoom, select a person to see them')
    renderer.domElement.setAttribute('role', 'img')
    host.prepend(renderer.domElement)

    // ---- Scene, sized to the tree ----
    const top = BASE + (gens - 1) * RISE, maxR = R[gens - 1] || 4
    const dist = Math.max(maxR * 2.3, top * 1.9) + 8
    const HOME = { tgt: new THREE.Vector3(0, (BASE + top) / 2, 0), pos: new THREE.Vector3(0, (BASE + top) / 2 + dist * 0.28, dist) }
    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0xf1ece1, dist * 0.95, dist * 2.3)
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, dist * 6)
    camera.position.copy(HOME.pos)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.copy(HOME.tgt)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 5
    controls.maxDistance = dist * 1.8
    controls.maxPolarAngle = 1.5
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    controls.autoRotate = !still && !selRef.current
    controls.autoRotateSpeed = 0.5

    scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfbd, 1.1))
    const sun = new THREE.DirectionalLight(0xfff3df, 1.6)
    sun.position.set(maxR, top * 2.2 + 6, maxR * 0.8)
    const phone = window.innerWidth < 640
    sun.castShadow = true
    sun.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048)
    sun.shadow.radius = 6
    Object.assign(sun.shadow.camera, { left: -maxR - 6, right: maxR + 6, top: maxR + 6, bottom: -maxR - 6, near: 1, far: top * 4 + maxR * 3 })
    scene.add(sun)
    const ground = new THREE.Mesh(new THREE.CircleGeometry(maxR + 14, 96), new THREE.MeshStandardMaterial({ color: 0xeee8dc, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)

    // ---- Trunk, roots and branches ----
    const bark = new THREE.MeshStandardMaterial({ color: 0x7c6a54, roughness: 0.92 })
    const mine = new THREE.MeshStandardMaterial({ color: 0xc9a65a, roughness: 0.6, metalness: 0.15 })
    const brass = new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: 0.45, metalness: 0.3, emissive: 0x3a2a08, emissiveIntensity: 0.35 })
    const add = (m: THREE.Mesh, shadow = true) => { m.castShadow = shadow; scene.add(m); return m }
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.75, BASE, 16), bark)).position.y = BASE / 2 - 0.3
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.3
      const c = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.6, 0), new THREE.Vector3(Math.cos(a) * 1.1, 0.05, Math.sin(a) * 1.1), new THREE.Vector3(Math.cos(a) * 2.4, -0.05, Math.sin(a) * 2.4))
      add(new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.16, 8), bark))
    }
    const radius = (g: number) => Math.max(0.07, 0.3 * 0.72 ** (g - 1))
    const branches = new Map<string, THREE.Mesh>()
    const up = (y: number) => new THREE.Vector3(0, y, 0)
    for (const n of nodes) if (n.par) {
      const p0 = n.par.c.clone().add(up(n.par.gen ? -0.45 : -0.3)), p3 = n.c.clone().add(up(-0.62))
      const out = new THREE.Vector3(p3.x - p0.x, 0, p3.z - p0.z).multiplyScalar(0.35)
      const curve = new THREE.CubicBezierCurve3(p0, p0.clone().add(up(1.1)).add(out), p3.clone().add(up(-1)), p3)
      branches.set(n.id, add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius(n.gen), 8), bark)))
      add(new THREE.Mesh(new THREE.SphereGeometry(radius(n.gen) * 1.25, 12, 8), bark), false).position.copy(p3)
    }
    for (const n of nodes) if (n.b) {
      const twig = new THREE.LineCurve3(pos.get(n.a.id)!.clone().add(up(-0.62)), pos.get(n.b.id)!.clone().add(up(-0.62)))
      add(new THREE.Mesh(new THREE.TubeGeometry(twig, 2, 0.045, 6), bark), false)
    }
    // Faint rings mark each generation's height.
    for (let g = 1; g < gens; g++) {
      const pts = Array.from({ length: 129 }, (_, i) => { const a = (i / 128) * Math.PI * 2; return new THREE.Vector3(R[g] * Math.cos(a), BASE + g * RISE - 0.62, R[g] * Math.sin(a)) })
      const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x8fa391, dashSize: 0.35, gapSize: 0.35, transparent: true, opacity: 0.45 }))
      ring.computeLineDistances()
      scene.add(ring)
    }
    // Leaves above the younger generations (a fixed seed, so the tree looks the same each visit).
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const leafy = nodes.filter((n) => n.gen >= 2 || (gens <= 2 && n.gen >= 1))
    const per = Math.max(4, Math.min(16, Math.floor(1500 / Math.max(1, leafy.length))))
    const leaves = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.3, 0), new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), Math.max(1, leafy.length * per))
    const greens = [0x9db59f, 0xb9c7b9, 0xc5d6ba, 0xa9bfa2], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3(), col = new THREE.Color()
    let li = 0
    for (const n of leafy) for (let i = 0; i < per; i++) {
      const a = rnd() * Math.PI * 2, r = 0.5 + rnd() * 1.7, s = 0.55 + rnd() * 0.7
      p3.set(n.c.x + Math.cos(a) * r, n.c.y + 1.05 + rnd() * 1.3, n.c.z + Math.sin(a) * r)
      q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3))
      leaves.setMatrixAt(li, m4.compose(p3, q, s3.set(s, s * 0.7, s)))
      leaves.setColorAt(li++, col.set(rnd() < 0.08 ? 0xd9b25c : greens[Math.floor(rnd() * 4)]))
    }
    leaves.count = li
    leaves.castShadow = true
    scene.add(leaves)

    // ---- People: labels that always face the viewer ----
    const small = people > 150
    const CW = small ? 192 : 320, CH = small ? 144 : 240, k = CW / 320
    const paint = (p: Person, gen: number, sel: boolean) => {
      const t = TINTS[((gen % TINTS.length) + TINTS.length) % TINTS.length], me = p.id === meId
      const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH
      const x = cv.getContext('2d')!
      x.scale(k, k)
      x.textAlign = 'center'; x.textBaseline = 'middle'
      if (sel) { x.beginPath(); x.arc(160, 78, 70, 0, 7); x.fillStyle = 'rgba(217,178,92,.35)'; x.fill() }
      x.beginPath(); x.arc(160, 78, 56, 0, 7); x.fillStyle = sel ? '#2E4A38' : t.bg; x.fill()
      x.lineWidth = me || sel ? 7 : 4; x.strokeStyle = sel ? '#D9B25C' : me ? '#86672A' : t.ink; x.stroke()
      const ini = `${p.given_names[0] ?? ''}${p.surname[0] ?? ''}`.toUpperCase() || '?'
      x.fillStyle = sel ? '#FAF8F3' : t.ink; x.font = '44px "EB Garamond", Georgia, serif'; x.fillText(ini, 160, 80)
      if (me) { x.fillStyle = '#86672A'; x.beginPath(); x.roundRect(212, 18, 70, 34, 17); x.fill(); x.fillStyle = '#FAF8F3'; x.font = '500 24px "EB Garamond", Georgia, serif'; x.fillText('You', 247, 36) }
      x.lineJoin = 'round'; x.strokeStyle = 'rgba(250,248,243,.92)'; x.lineWidth = 9
      const name = fullName(p), years = lifespan(p)
      x.font = `${sel ? '500 ' : ''}34px "EB Garamond", Georgia, serif`
      const nm = x.measureText(name).width > 300 ? p.given_names.split(' ')[0] || name : name
      x.strokeText(nm, 160, 172); x.fillStyle = '#2A2A26'; x.fillText(nm, 160, 172)
      if (years) { x.font = 'italic 26px "EB Garamond", Georgia, serif'; x.strokeText(years, 160, 210); x.fillStyle = '#6F6A5E'; x.fillText(years, 160, 210) }
      const tex = new THREE.CanvasTexture(cv)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy()
      return tex
    }
    const sprites = new Map<string, THREE.Sprite>()
    const genOf = (id: string) => nodeOf.get(id)?.gen ?? 0
    const drawPeople = () => {
      for (const [id, at] of pos) {
        const p = graph.people.get(id)!
        let s = sprites.get(id)
        if (!s) {
          s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false }))
          s.center.set(0.5, 1 - 78 / 240); s.scale.set(2.2, 1.65, 1); s.position.copy(at); s.userData.id = id; s.renderOrder = 2
          scene.add(s); sprites.set(id, s)
        }
        s.material.map?.dispose()
        s.material.map = paint(p, genOf(id), id === selRef.current)
        s.material.needsUpdate = true
      }
    }
    drawPeople()
    // EB Garamond may still be loading: draw again once it's ready so the labels use it.
    let alive = true
    document.fonts?.load('34px "EB Garamond"').then(() => { if (alive) drawPeople() }).catch(() => {})

    // ---- Brass lines and selection ----
    const myLine = lineTo(meId)
    let marked: string | null = selRef.current
    const lines = () => { const sel = lineTo(marked); for (const [id, m] of branches) m.material = sel.has(id) ? brass : myLine.has(id) ? mine : bark }
    lines()
    sceneApi.current = {
      mark: (id) => {
        const was = marked; marked = id; selRef.current = id
        for (const p of [was, id]) if (p && sprites.has(p)) { const s = sprites.get(p)!; s.material.map?.dispose(); s.material.map = paint(graph.people.get(p)!, genOf(p), p === id); s.material.needsUpdate = true }
        lines()
      },
    }

    // ---- Camera moves ----
    let glide: { t0: number; p0: THREE.Vector3; q0: THREE.Vector3; p1: THREE.Vector3; q1: THREE.Vector3 } | null = null
    const flyTo = (p1: THREE.Vector3, q1: THREE.Vector3) => {
      if (still) { camera.position.copy(p1); controls.target.copy(q1); return }
      glide = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), p1, q1 }
    }
    const narrow = () => host.clientWidth < 640
    const home = () => flyTo(HOME.pos.clone().sub(HOME.tgt).multiplyScalar(narrow() ? 1.35 : 1).add(HOME.tgt), HOME.tgt.clone())
    const focus = (id: string) => {
      const p = pos.get(id)
      if (!p) { missingRef.current?.(id); return }
      controls.autoRotate = false
      const out = new THREE.Vector3(p.x, 0, p.z)
      if (out.lengthSq() < 0.01) out.set(0, 0, 1)
      out.normalize()
      // On phones the card is a bottom sheet, so the person sits higher on the screen.
      flyTo(p.clone().addScaledVector(out, narrow() ? 12 : 9.5).add(up(2.6)), p.clone().add(up(narrow() ? -1.6 : 0)))
    }
    const zoomBy = (f: number) => { const d = camera.position.clone().sub(controls.target).divideScalar(f); if (d.length() > controls.minDistance && d.length() < controls.maxDistance) flyTo(controls.target.clone().add(d), controls.target.clone()) }
    handleRef.current = { zoomTo: (id) => focus(id), fit: () => home(), zoomBy, expandAll: () => {}, collapseAll: () => {} }
    const stopSpin = () => { glide = null; controls.autoRotate = false }
    controls.addEventListener('start', stopSpin)

    // ---- Tap a person (a drag is not a tap) and hover ----
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), all = [...sprites.values()]
    const hit = (ev: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect()
      ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ptr, camera)
      return (ray.intersectObjects(all)[0]?.object.userData.id as string | undefined) ?? null
    }
    let down: { x: number; y: number; id: number } | null = null, hover: string | null = null
    const activePtrs = new Set<number>()
    const onDown = (ev: PointerEvent) => {
      activePtrs.add(ev.pointerId)
      down = activePtrs.size === 1 ? { x: ev.clientX, y: ev.clientY, id: ev.pointerId } : null
    }
    const onUp = (ev: PointerEvent) => {
      activePtrs.delete(ev.pointerId)
      const slop = ev.pointerType === 'touch' ? 14 : 6
      if (down && down.id === ev.pointerId && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < slop) selectRef.current(hit(ev))
      down = null
    }
    const onCancel = (ev: PointerEvent) => { activePtrs.delete(ev.pointerId); down = null }
    const onMove = (ev: PointerEvent) => {
      if (ev.buttons || ev.pointerType !== 'mouse') return
      const id = hit(ev)
      if (id === hover) return
      if (hover) sprites.get(hover)?.scale.set(2.2, 1.65, 1)
      if (id) sprites.get(id)?.scale.set(2.42, 1.815, 1)
      hover = id
      renderer.domElement.style.cursor = id ? 'pointer' : ''
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointercancel', onCancel)
    renderer.domElement.addEventListener('pointermove', onMove)

    const size = () => {
      const w = host.clientWidth, h = host.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.fov = w / h < 0.8 ? 52 : 38
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(size)
    ro.observe(host)
    size()
    if (narrow()) camera.position.copy(HOME.pos.clone().sub(HOME.tgt).multiplyScalar(1.35).add(HOME.tgt))
    if (selRef.current) focus(selRef.current)
    const renderLoop = (now: number) => {
      if (glide) {
        const t = Math.min(1, (now - glide.t0) / 900), e2 = ease(t)
        camera.position.lerpVectors(glide.p0, glide.p1, e2)
        controls.target.lerpVectors(glide.q0, glide.q1, e2)
        if (t === 1) glide = null
      }
      controls.update()
      renderer.render(scene, camera)
    }
    const syncVis = () => renderer.setAnimationLoop(document.hidden ? null : renderLoop)
    document.addEventListener('visibilitychange', syncVis)
    syncVis()

    return () => {
      alive = false
      sceneApi.current = null
      handleRef.current = null
      ro.disconnect()
      document.removeEventListener('visibilitychange', syncVis)
      renderer.setAnimationLoop(null)
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointercancel', onCancel)
      renderer.domElement.removeEventListener('pointermove', onMove)
      controls.removeEventListener('start', stopSpin)
      controls.dispose()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        for (const mat of ([] as THREE.Material[]).concat(m.material ?? [])) { (mat as THREE.SpriteMaterial).map?.dispose(); mat.dispose() }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [graph, meId, handleRef])

  // Selection changes repaint two labels and the brass line; the camera move comes from ChartPage's zoomTo.
  useEffect(() => { selRef.current = selectedId; sceneApi.current?.mark(selectedId) }, [selectedId])

  return <div ref={hostRef} className="h-full w-full" style={{ background: 'radial-gradient(120% 90% at 50% 0%, #FDFCF8, #F1ECE1 70%, #E8E1D2)' }} />
}
