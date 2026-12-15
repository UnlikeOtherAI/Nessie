import type * as Three from 'three'

const logoUrl = '/nessie-mark.svg'
// The back logo: its centre height and its size, as fractions of the model.
const logoHeight = 0.69
const logoScale = 0.13
// The disc closing the old logo opening, as a fraction of the model's width.
const patchScale = 0.2
// An original arrow pointer: white with a navy outline and a soft shadow. Its
// tip sits near the canvas's top-left corner, which is where the shader anchors it.
export function drawCursor(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')
  if (!context) return
  const scale = canvas.width / 128
  context.scale(scale, scale)
  context.beginPath()
  context.moveTo(10, 8)
  context.lineTo(10, 104)
  context.lineTo(34, 82)
  context.lineTo(50, 118)
  context.lineTo(68, 110)
  context.lineTo(52, 75)
  context.lineTo(86, 75)
  context.closePath()
  context.shadowColor = 'rgba(0, 0, 0, 0.35)'
  context.shadowBlur = 8
  context.shadowOffsetY = 3
  context.fillStyle = '#ffffff'
  context.fill()
  context.shadowColor = 'transparent'
  context.lineJoin = 'round'
  context.lineWidth = 7
  context.strokeStyle = '#0b172a'
  context.stroke()
}

// Draws the cursor and its click ripple over the screenshot inside the screen's
// own shader, so moving it costs a few uniforms instead of re-uploading the
// 2048px screenshot texture every frame.
export const cursorShaderHead = `
uniform sampler2D uCursor;
uniform vec2 uCursorUv;
uniform float uCursorSize;
uniform float uCursorOn;
uniform float uClick;
`

export const cursorShaderBody = `
if (uCursorOn > 0.5) {
  vec2 offset = vec2(vMapUv.x - uCursorUv.x, uCursorUv.y - vMapUv.y);
  if (uClick > 0.0) {
    float radius = uClick * uCursorSize * 0.9;
    float edge = abs(length(offset) - radius);
    float ring = (1.0 - smoothstep(0.0, uCursorSize * 0.12, edge)) * (1.0 - uClick);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.01, 0.4, 0.98), ring * 0.6);
  }
  float press = 1.0 - 0.15 * sin(uClick * 3.14159);
  vec2 local = offset / (uCursorSize * press);
  if (local.x >= 0.0 && local.x <= 1.0 && local.y >= 0.0 && local.y <= 1.0) {
    vec4 arrow = texture2D(uCursor, vec2(local.x, 1.0 - local.y));
    diffuseColor.rgb = mix(diffuseColor.rgb, arrow.rgb, arrow.a);
  }
}
`

type BackLogo = { patch: Three.MeshStandardMaterial; panel: Three.Material }

// Casts in from both sides of the centred model at logo height, off to one
// side: removing the manufacturer logo left an opening in the middle of the
// back shell, and a ray through it finds nothing. The side whose first hit is
// not the screen is the back. A disc in the panel's own material closes the
// opening, and the mark sits on the disc.
export function addBackLogo(
  THREE: typeof Three,
  model: Three.Object3D,
  size: Three.Vector3,
  onLoad: () => void,
): BackLogo | null {
  const y = -size.y / 2 + logoHeight * size.y
  for (const side of [1, -1]) {
    const probe = new THREE.Vector3(side * size.x, y, size.z * 0.22)
    const hit = new THREE.Raycaster(probe, new THREE.Vector3(-side, 0, 0)).intersectObject(model, true)[0]
    if (!hit?.face || hit.object.userData.isScreen) continue

    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
    if (normal.x * side < 0) normal.negate()
    // Project the panel's centre line onto the plane of the surface just hit.
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point)
    const centreRay = new THREE.Ray(new THREE.Vector3(side * size.x, y, 0), new THREE.Vector3(-side, 0, 0))
    const centre = centreRay.intersectPlane(plane, new THREE.Vector3())
    if (!centre) continue

    const place = (mesh: Three.Mesh, lift: number) => {
      const at = centre.clone().addScaledVector(normal, size.x * lift)
      model.add(mesh)
      mesh.position.copy(at).sub(model.position)
      mesh.updateMatrixWorld()
      mesh.lookAt(at.clone().add(normal))
    }

    const hitMaterial = (hit.object as Three.Mesh).material
    const panel = (Array.isArray(hitMaterial) ? hitMaterial[0] : hitMaterial) as Three.MeshStandardMaterial
    const patch = panel.clone()
    patch.polygonOffset = true
    patch.polygonOffsetFactor = -2
    place(new THREE.Mesh(new THREE.CircleGeometry((patchScale * size.z) / 2, 64), patch), 0.002)

    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 512
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    // Not tone mapped, so the mark keeps its true brand colours.
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      roughness: 0.3,
      metalness: 0.15,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    })
    const edge = logoScale * size.z
    place(new THREE.Mesh(new THREE.PlaneGeometry(edge, edge), material), 0.004)

    const image = new Image()
    image.onload = () => {
      const context = canvas.getContext('2d')
      if (!context) return
      const scale = Math.min(canvas.width / image.width, canvas.height / image.height)
      const width = image.width * scale
      const height = image.height * scale
      context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
      texture.needsUpdate = true
      onLoad()
    }
    image.src = logoUrl
    return { patch, panel }
  }
  return null
}

// A soft blurred ellipse on the floor under the stand, turning with the model.
// It is ignored by the full-screen tap test, so tapping it still dismisses.
export function addFloorShadow(THREE: typeof Three, pivot: Three.Object3D, size: Three.Vector3) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128)
    gradient.addColorStop(0, 'rgba(11, 23, 42, 0.62)')
    gradient.addColorStop(0.45, 'rgba(11, 23, 42, 0.28)')
    gradient.addColorStop(1, 'rgba(11, 23, 42, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 256, 256)
  }
  const texture = new THREE.CanvasTexture(canvas)
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)
  shadow.rotation.x = -Math.PI / 2
  // After lying flat, the plane's x runs front to back and its y across the width.
  shadow.scale.set(size.x * 1.25, size.z * 0.5, 1)
  shadow.position.set(0, -size.y / 2, 0)
  shadow.renderOrder = -1
  shadow.userData.ignoreHit = true
  pivot.add(shadow)
}

