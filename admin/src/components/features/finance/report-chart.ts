/** Render the existing seed report's dated conversion from the same amounts as its readback. */
export const convertedSeedReportChart = (converted: number): string => {
  const income = [450, 0, 0, 0], spending = [800, 120 + converted, 88, 0]
  const maximum = Math.max(...income, ...spending)
  const bars = income.map((value, index) => {
    const x = 30 + index * 82, h1 = value / maximum * 160, h2 = spending[index]! / maximum * 160
    return `<rect x="${x}" y="${200 - h1}" width="15" height="${h1}" fill="#43515e"/>`
      + `<rect x="${x + 18}" y="${200 - h2}" width="15" height="${h2}" fill="#a8b0b8"/>`
      + `<text x="${x}" y="220">${index + 1} Nov</text>`
  }).join('')
  return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 280">'
    + '<rect width="360" height="280" fill="white"/><g font-family="Arial" font-size="13" fill="#27313b">'
    + '<text x="14" y="20">Income and spending · GBP</text>' + bars
    + `<text x="14" y="247">Income · £450.00 total</text><text x="14" y="269">Spending · £${(1008 + converted)
      .toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} total</text></g></svg>`)
}
