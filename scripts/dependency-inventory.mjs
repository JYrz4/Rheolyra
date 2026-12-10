import fs from 'node:fs';

const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const output = new URL('../docs/npm-dependencies.tsv', import.meta.url);

const columns = ['lockfile path', 'version', 'declared license', 'scope', 'source', 'integrity'];
const rows = Object.entries(lock.packages).filter(([location]) => location).sort(([a], [b]) => a < b ? -1 : 1)
  .map(([location, entry]) => {
    if (!entry.version || !entry.license || !entry.resolved || !entry.integrity) {
      throw new Error(`Incomplete version, licence or provenance for ${location}.`);
    }
    return [location, entry.version, entry.license, entry.dev ? 'development' : 'dependency',
      entry.resolved, entry.integrity];
  });
const inventory = [columns, ...rows].map(row => row.join('\t')).join('\n') + '\n';

if (process.argv.includes('--check')) {
  if (fs.readFileSync(output, 'utf8') !== inventory) {
    console.error('Dependency inventory is stale. Run node scripts/dependency-inventory.mjs.');
    process.exitCode = 1;
  }
} else {
  fs.writeFileSync(output, inventory);
}
