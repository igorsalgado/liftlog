// Renders the PWA PNG icons from the SVG sources. Run inside the web container:
//   docker compose run --rm -T --no-deps web sh -c "npm i --no-save sharp && node scripts/gen-icons.mjs"
import sharp from 'sharp'

const out = [
  ['public/icon.svg', 'public/pwa-192x192.png', 192],
  ['public/icon.svg', 'public/pwa-512x512.png', 512],
  ['public/icon.svg', 'public/apple-touch-icon.png', 180],
  ['scripts/icon-maskable.svg', 'public/maskable-512x512.png', 512],
]

for (const [src, dest, size] of out) {
  await sharp(src, { density: 300 }).resize(size, size).png().toFile(dest)
  console.log(dest)
}
