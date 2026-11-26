// Packs the extension into dist/<name>-<version>.vsix: a zip VS Code installs.
// No dependencies. `--install` also installs it with `code --install-extension`
// (and `--profile <name>` into that profile).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const INCLUDED = ['package.json', 'README.md', 'LICENSE', 'src', 'media'];

const files = INCLUDED.flatMap((entry) =>
	statSync(join(root, entry)).isDirectory()
		? readdirSync(join(root, entry), { recursive: true })
				.map((name) => join(entry, String(name)))
				.filter((file) => statSync(join(root, file)).isFile())
		: [entry],
)
	.filter((file) => !file.endsWith('.test.js') && file !== join('media', 'icon.svg'))
	.sort();

const archive = zip([
	{ name: '[Content_Types].xml', data: Buffer.from(contentTypes(files)) },
	{ name: 'extension.vsixmanifest', data: Buffer.from(vsixManifest(manifest)) },
	...files.map((file) => ({ name: `extension/${file.split(sep).join('/')}`, data: readFileSync(join(root, file)) })),
]);

mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', `${manifest.name}-${manifest.version}.vsix`);
writeFileSync(out, archive);
console.log(`Packed ${relative(process.cwd(), out)}: ${files.length} files, ${archive.length} bytes`);

if (process.argv.includes('--install')) {
	// `--profile <name>` installs into that VS Code profile (a window's profile has its own extensions).
	const profile = process.argv[process.argv.indexOf('--profile') + 1];
	const profileArgs = process.argv.includes('--profile') && profile ? ['--profile', profile] : [];
	execFileSync('code', ['--install-extension', out, '--force', ...profileArgs], { stdio: 'inherit' });
	console.log('Installed. Run "Developer: Reload Window" in VS Code to load it.');
}

function contentTypes(names) {
	const types = {
		'.css': 'text/css',
		'.js': 'application/javascript',
		'.json': 'application/json',
		'.md': 'text/markdown',
		'.png': 'image/png',
		'.svg': 'image/svg+xml',
		'.vsixmanifest': 'text/xml',
	};
	const used = new Set(['.vsixmanifest', ...names.map((name) => extname(name).toLowerCase())]);
	const defaults = [...used]
		.filter((ext) => types[ext])
		.map((ext) => `<Default Extension="${ext}" ContentType="${types[ext]}"/>`)
		.join('');
	return `<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults}</Types>`;
}

function vsixManifest(m) {
	const x = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
	<Metadata>
		<Identity Language="en-US" Id="${x(m.name)}" Version="${x(m.version)}" Publisher="${x(m.publisher)}"/>
		<DisplayName>${x(m.displayName)}</DisplayName>
		<Description xml:space="preserve">${x(m.description)}</Description>
		<Categories>${x((m.categories ?? []).join(','))}</Categories>
		<Tags>${x((m.keywords ?? []).join(','))}</Tags>
		<GalleryFlags>Public</GalleryFlags>
		<Properties>
			<Property Id="Microsoft.VisualStudio.Code.Engine" Value="${x(m.engines.vscode)}"/>
			<Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value=""/>
			<Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value=""/>
			<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
			<Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value=""/>
		</Properties>
	</Metadata>
	<Installation>
		<InstallationTarget Id="Microsoft.VisualStudio.Code"/>
	</Installation>
	<Dependencies/>
	<Assets>
		<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
		<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
		<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
		<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${x(m.icon)}" Addressable="true"/>
	</Assets>
</PackageManifest>
`;
}

/** A plain zip (deflate, UTF-8 names, timestamps at 1980-01-01 so builds repeat). */
function zip(entries) {
	const DATE = (1 << 5) | 1; // 1980-01-01 in DOS format
	const parts = [];
	const directory = [];
	let offset = 0;

	for (const { name, data } of entries) {
		const nameBytes = Buffer.from(name, 'utf8');
		const packed = deflateRawSync(data);
		const crc = crc32(data);

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4); // version needed
		local.writeUInt16LE(0x0800, 6); // UTF-8 names
		local.writeUInt16LE(8, 8); // deflate
		local.writeUInt16LE(0, 10); // time
		local.writeUInt16LE(DATE, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(packed.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBytes.length, 26);
		local.writeUInt16LE(0, 28); // extra
		parts.push(local, nameBytes, packed);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4); // made by
		central.writeUInt16LE(20, 6); // needed
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(8, 10);
		central.writeUInt16LE(0, 12);
		central.writeUInt16LE(DATE, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(packed.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBytes.length, 28);
		central.writeUInt32LE(offset, 42); // extra, comment, disk, attributes stay 0
		directory.push(central, nameBytes);

		offset += local.length + nameBytes.length + packed.length;
	}

	const directorySize = directory.reduce((size, part) => size + part.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directorySize, 12);
	end.writeUInt32LE(offset, 16);

	return Buffer.concat([...parts, ...directory, end]);
}
