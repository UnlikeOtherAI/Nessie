export const pdf = (secondPage = false) => {
  const text = [
    '0.92 0.94 0.97 rg 24 300 352 245 re f',
    '0.12 0.19 0.30 rg BT /F 24 Tf 42 510 Td (Workshop agenda) Tj',
    '/F 13 Tf 0 -46 Td (09:00  Registration) Tj',
    '0 -28 Td (09:30  Welcome and introductions) Tj',
    '0 -28 Td (10:00  Printmaking demonstration) Tj',
    '0 -28 Td (11:30  Open studio) Tj ET',
  ].join('\n')
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 575] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    secondPage ? '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>' : '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    page,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    ...(secondPage ? [page] : []),
  ]
  let file = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = file.length
    file += `${i + 1} 0 obj\n${object}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  const start = file.length
  const count = objects.length + 1
  file += `xref\n0 ${count}\n0000000000 65535 f \n${offsets.join('')}trailer\n`
    + `<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(file)
}

export const audio = () => {
  const wav = Buffer.alloc(44 + 8000 * 2 * 8)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  return wav
}

export const video = async browser => {
  const page = await browser.newPage()
  try {
    return Buffer.from(await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const ctx = canvas.getContext('2d')
      const stream = canvas.captureStream(20)
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
      const chunks = []
      recorder.ondataavailable = event => chunks.push(event.data)
      const recorded = new Promise(resolve => { recorder.onstop = resolve })
      const paint = () => {
        ctx.fillStyle = '#273750'
        ctx.fillRect(0, 0, 640, 360)
        ctx.fillStyle = '#e4b469'
        ctx.fillRect(68, 75, 504, 210)
        ctx.fillStyle = '#273750'
        ctx.font = '32px sans-serif'
        ctx.fillText('Studio tour', 104, 194)
      }
      recorder.start()
      const timer = setInterval(paint, 50)
      await new Promise(resolve => setTimeout(resolve, 700))
      clearInterval(timer)
      recorder.stop()
      await recorded
      stream.getTracks().forEach(track => track.stop())
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
    }))
  } finally {
    await page.close()
  }
}
