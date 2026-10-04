import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const projectRoot = process.cwd();
const sourceDirectory = resolve(projectRoot, 'node_modules', '@mlightcad', 'libredwg-web', 'wasm');
const targetDirectory = resolve(projectRoot, 'public', 'wasm');

await mkdir(targetDirectory, { recursive: true });

let entries;
try {
  entries = await readdir(sourceDirectory, { withFileTypes: true });
} catch (error) {
  throw new Error(
    `LibreDWG WASM klasörü bulunamadı: ${sourceDirectory}. Önce npm install çalıştırın.`,
    { cause: error },
  );
}

const wasmFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.wasm'));
if (wasmFiles.length === 0) {
  throw new Error(`LibreDWG paketinde .wasm dosyası bulunamadı: ${sourceDirectory}`);
}

for (const file of wasmFiles) {
  await copyFile(resolve(sourceDirectory, file.name), resolve(targetDirectory, file.name));
  process.stdout.write(`LibreDWG varlığı kopyalandı: public/wasm/${file.name}\n`);
}
