import type * as Three from 'three'
import { reportWebFault } from '../lib/error-reporting'
import type { DeviceColour } from './content'
import { addBackLogo, addFloorShadow, cursorShaderBody, cursorShaderHead, drawCursor } from './desktop3d-details'

const modelUrl = '/models/desktop.glb'
// The screen's UVs cover only this horizontal band of its square texture; the
// band's top edge is at the higher v.
const screenBand = { top: 0.2394, bottom: 0.793 }
const textureSize = 2048
// The fake cursor: its size as a share of the screen width (large enough to read
// on the small hero display), the area its tip stays inside so the whole arrow
// remains on the display, and its timings.
const cursorSize = 0.07
const cursorArea = { left: 0.05, right: 0.88, top: 0.07, bottom: 0.84 }
const cursorMoveMs = 1100
const cursorClickMs = 380
const cursorSwapAt = 0.35

export type SceneHandle = {
  setShot: (src: string) => void
  setAngle: (angle: number) => void
  setPitch: (pitch: number) => void
  setDragging: (dragging: boolean) => void
  setColour: (colour: DeviceColour) => void
  setCursorEnabled: (enabled: boolean) => void
  hitTest: (clientX: number, clientY: number) => boolean
  dispose: () => void
}

const loadSceneModules = () => Promise.all([
  import('three'),
  import('three/addons/loaders/GLTFLoader.js'),
  import('three/addons/environments/RoomEnvironment.js'),
])

export async function createScene(
  host: HTMLElement,
  startAngle: number,
  colour: DeviceColour,
  onFault: () => void,
): Promise<SceneHandle | null> {
  const canvas = document.createElement('canvas')
  let gl: WebGL2RenderingContext | null
  try {
    gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
  } catch {
    return null
  }
  if (!gl) return null
  const modules = await loadSceneModules().catch((error: unknown) => {
    if (navigator.onLine !== false) reportWebFault(error, 'chunk-load', 'webgl_chunk_load')
    return null
  })
  if (!modules) return null
  const [THREE, { GLTFLoader }, { RoomEnvironment }] = modules

  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  let shaderFailed = false
  renderer.debug.onShaderError = () => { shaderFailed = true }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  // Neutral tone mapping keeps the pale case colours true; ACES pushed the
  // chin to white wherever it faced the light head-on.
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.domElement.className = 'n-device-canvas'
  renderer.domElement.setAttribute('aria-hidden', 'true')

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  try {
    scene.environment = pmrem.fromScene(room, 0.04).texture
  } catch (error) {
    if (!shaderFailed) {
      pmrem.dispose()
      renderer.dispose()
      throw error
    }
  } finally {
    room.dispose()
  }
  if (shaderFailed) {
    scene.environment?.dispose()
    pmrem.dispose()
    renderer.dispose()
    reportWebFault(undefined, 'webgl', 'webgl_shader')
    return null
  }
  scene.environmentIntensity = 1
  const key = new THREE.DirectionalLight(0xffffff, 0.85)
  key.position.set(-2, 3, 4)
  scene.add(key)

  let model: Three.Group
  try {
    model = (await new GLTFLoader().loadAsync(modelUrl)).scene
  } catch (error) {
    scene.environment?.dispose()
    renderer.dispose()
    pmrem.dispose()
    throw error
  }

  let yaw = startAngle
  let targetYaw = startAngle
  let pitch = 0
  let targetPitch = 0
  let dragging = false
  let dirty = true
  let frame = 0
  let requestedShot: HTMLImageElement | null = null
  let shownShot = false
  let cursorEnabled = true
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  // Screenshots are painted into the screen's UV band on a canvas texture.
  const screenCanvas = document.createElement('canvas')
  screenCanvas.width = textureSize
  screenCanvas.height = textureSize
  const context = screenCanvas.getContext('2d')
  const texture = new THREE.CanvasTexture(screenCanvas)
  texture.flipY = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()

  const cursorCanvas = document.createElement('canvas')
  cursorCanvas.width = 256
  cursorCanvas.height = 256
  drawCursor(cursorCanvas)
  const cursorTexture = new THREE.CanvasTexture(cursorCanvas)
  cursorTexture.colorSpace = THREE.SRGBColorSpace
  const cursorUniforms = {
    uCursor: { value: cursorTexture },
    uCursorUv: { value: new THREE.Vector2() },
    uCursorSize: { value: cursorSize },
    uCursorOn: { value: 1 },
    uClick: { value: 0 },
  }
  const screenMaterial = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
  screenMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cursorUniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${cursorShaderHead}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${cursorShaderBody}`)
  }

  // The cursor's tip, in screen coordinates: 0–1 from the display's left and top.
  const cursor = {
    x: 0.62,
    y: 0.55,
    fromX: 0.62,
    fromY: 0.55,
    toX: 0.62,
    toY: 0.55,
    phase: 'idle' as 'idle' | 'moving' | 'clicking',
    start: 0,
    pending: null as HTMLImageElement | null,
  }
  const placeCursor = () => {
    const v = screenBand.bottom - cursor.y * (screenBand.bottom - screenBand.top)
    cursorUniforms.uCursorUv.value.set(cursor.x, v)
  }
  placeCursor()

  // The model's light blue material is the chin and stand, dark blue the rear
  // shell; both are repainted in the chosen case colour.
  const fronts: Three.MeshStandardMaterial[] = []
  const backs: Three.MeshStandardMaterial[] = []
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    const material = object.material as Three.MeshStandardMaterial
    if (material.name === 'Screen') {
      object.material = screenMaterial
      object.userData.isScreen = true
    } else if (material.name === 'LightBlue' && !fronts.includes(material)) {
      fronts.push(material)
    } else if (material.name === 'DarkBlue' && !backs.includes(material)) {
      backs.push(material)
    }
  })
  // Kept mostly non-metallic: as a strong metal the flat chin mirrors the white
  // studio light head-on and the case colour washes out in the full-screen view.
  for (const material of [...fronts, ...backs]) {
    material.metalness = Math.min(material.metalness, 0.15)
    material.metalnessMap = null
    material.roughness = Math.max(material.roughness, 0.45)
    material.needsUpdate = true
  }
  const paint = (next: DeviceColour) => {
    for (const material of fronts) material.color.set(next.front)
    for (const material of backs) material.color.set(next.back)
  }
  paint(colour)

  // Centre the model on its bounds, mark its back, and scale its largest side to 1.
  const box = new THREE.Box3().setFromObject(model)
  const size = box.getSize(new THREE.Vector3())
  model.position.sub(box.getCenter(new THREE.Vector3()))
  model.updateMatrixWorld(true)
  const backLogo = addBackLogo(THREE, model, size, () => {
    dirty = true
  })
  if (backLogo) {
    const group = fronts.some((material) => material === backLogo.panel) ? fronts : backs
    group.push(backLogo.patch)
  }
  const pivot = new THREE.Group()
  pivot.add(model)
  addFloorShadow(THREE, pivot, size)
  pivot.scale.setScalar(1 / Math.max(size.x, size.y, size.z))
  pivot.rotation.y = startAngle
  scene.add(pivot)

  const camera = new THREE.PerspectiveCamera(26, 1, 0.01, 50)
  camera.position.set(0, 0.02, 2.25)
  camera.lookAt(0, 0, 0)

  const drawShot = (image: HTMLImageElement) => {
    if (!context) return
    const bandTop = screenBand.top * textureSize
    const bandHeight = (screenBand.bottom - screenBand.top) * textureSize
    const scale = Math.max(textureSize / image.width, bandHeight / image.height)
    const width = image.width * scale
    const height = image.height * scale
    context.fillStyle = '#0b172a'
    context.fillRect(0, 0, textureSize, textureSize)
    // The screen's UVs run bottom-up, so the image is flipped about the band's
    // centre line or it renders upside down.
    context.save()
    context.translate(0, 2 * bandTop + bandHeight)
    context.scale(1, -1)
    context.drawImage(image, (textureSize - width) / 2, bandTop + (bandHeight - height) / 2, width, height)
    context.restore()
    texture.needsUpdate = true
    shownShot = true
    dirty = true
  }

  // Glide to a random spot at least a quarter of the display away, then click;
  // the new screenshot lands a moment into the click.
  const clickTo = (image: HTMLImageElement) => {
    let toX = cursor.x
    let toY = cursor.y
    for (let attempt = 0; attempt < 12 && Math.hypot(toX - cursor.x, toY - cursor.y) < 0.25; attempt++) {
      toX = cursorArea.left + Math.random() * (cursorArea.right - cursorArea.left)
      toY = cursorArea.top + Math.random() * (cursorArea.bottom - cursorArea.top)
    }
    Object.assign(cursor, { fromX: cursor.x, fromY: cursor.y, toX, toY, phase: 'moving', start: performance.now() })
    cursor.pending = image
  }

  const resize = () => {
    const { width, height } = host.getBoundingClientRect()
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    dirty = true
  }
  let failed = false
  const fail = (error: unknown, faultCode: 'webgl_context_lost' | 'webgl_render' | 'webgl_shader') => {
    if (failed) return
    failed = true
    cancelAnimationFrame(frame)
    reportWebFault(error, 'webgl', faultCode)
    onFault()
  }
  const onContextLost = () => fail(undefined, 'webgl_context_lost')
  canvas.addEventListener('webglcontextlost', onContextLost)
  const observer = new ResizeObserver(() => {
    try {
      resize()
    } catch (error) {
      fail(error, 'webgl_render')
    }
  })
  observer.observe(host)

  const renderFrame = () => {
    const ease = reduceMotion ? 1 : dragging ? 0.35 : 0.09
    const yawDelta = targetYaw - yaw
    const pitchDelta = targetPitch - pitch
    if (Math.abs(yawDelta) > 0.0005 || Math.abs(pitchDelta) > 0.0005) {
      yaw += yawDelta * ease
      pitch += pitchDelta * ease
      pivot.rotation.set(pitch, yaw, 0)
      dirty = true
    }
    if (cursor.phase !== 'idle') {
      const now = performance.now()
      if (cursor.phase === 'moving') {
        const t = Math.min(1, (now - cursor.start) / cursorMoveMs)
        const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
        cursor.x = cursor.fromX + (cursor.toX - cursor.fromX) * eased
        cursor.y = cursor.fromY + (cursor.toY - cursor.fromY) * eased
        if (t >= 1) Object.assign(cursor, { phase: 'clicking', start: now })
      } else {
        const t = Math.min(1, (now - cursor.start) / cursorClickMs)
        cursorUniforms.uClick.value = t
        if (t >= cursorSwapAt && cursor.pending) {
          drawShot(cursor.pending)
          cursor.pending = null
        }
        if (t >= 1) {
          cursor.phase = 'idle'
          cursorUniforms.uClick.value = 0
        }
      }
      placeCursor()
      dirty = true
    }
    if (!dirty) return
    dirty = false
    renderer.render(scene, camera)
  }

  const tick = () => {
    if (failed) return
    try {
      renderFrame()
      if (!shaderFailed) frame = requestAnimationFrame(tick)
    } catch (error) {
      if (!shaderFailed) fail(error, 'webgl_render')
    }
    if (shaderFailed) fail(undefined, 'webgl_shader')
  }
  host.appendChild(renderer.domElement)
  frame = requestAnimationFrame(() => {
    try {
      resize()
      tick()
    } catch (error) {
      fail(error, 'webgl_render')
    }
  })

  return {
    setShot(src) {
      const image = new Image()
      requestedShot = image
      image.onload = () => {
        if (requestedShot !== image) return
        if (!shownShot || !cursorEnabled || reduceMotion) drawShot(image)
        else clickTo(image)
      }
      image.onerror = () => {
        if (requestedShot === image && navigator.onLine !== false) reportWebFault(undefined, 'webgl', 'webgl_texture')
      }
      image.src = src
    },
    setAngle(next) {
      targetYaw = next
    },
    setPitch(next) {
      targetPitch = next
    },
    setDragging(next) {
      dragging = next
    },
    setColour(next) {
      paint(next)
      dirty = true
    },
    setCursorEnabled(enabled) {
      cursorEnabled = enabled
      cursorUniforms.uCursorOn.value = enabled ? 1 : 0
      if (!enabled) {
        if (cursor.pending) drawShot(cursor.pending)
        cursor.pending = null
        cursor.phase = 'idle'
        cursorUniforms.uClick.value = 0
      }
      dirty = true
    },
    hitTest(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect()
      const point = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      )
      const ray = new THREE.Raycaster()
      ray.setFromCamera(point, camera)
      return ray.intersectObject(pivot, true).some((hit) => !hit.object.userData.ignoreHit)
    },
    dispose() {
      requestedShot = null
      cancelAnimationFrame(frame)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      observer.disconnect()
      pivot.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of materials) {
          ;(material as Three.MeshStandardMaterial).map?.dispose()
          material.dispose()
        }
      })
      cursorTexture.dispose()
      texture.dispose()
      scene.environment?.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
