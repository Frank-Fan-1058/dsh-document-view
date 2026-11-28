# NOTICE

`dsh-document-view` is licensed under the **GNU Affero General Public License,
version 3 or later** — see [LICENSE](LICENSE).

Version 1.2.4 and earlier were published under the MIT license. The relicense to
AGPL-3.0-or-later happened together with the optional SuperDoc integration: the
plugin now loads SuperDoc's AGPL-licensed editor from the user's own install, and
AGPL is the license that combination requires.

## Third-party components

### SuperDoc editor (`superdoc`, `@superdoc/*`)

The optional Word editor uses [SuperDoc](https://github.com/superdoc/docx-editor),
which is **not bundled with this package**. It is declared as a dependency, so the
package manager that installs this plugin fetches SuperDoc from the public npm
registry into the user's own `node_modules`. At runtime this plugin only reads
those files from disk and hands them to the browser; it does not republish,
mirror, or modify them.

- `superdoc` (the editor UI) is licensed **AGPL-3.0**.
- `@superdoc/docx-engine` (the layout/editing engine) is **proprietary software**,
  licensed under the *SuperDoc DOCX Engine Proprietary License*
  (<https://docs.superdoc.dev/resources/docx-engine-license>). That license is
  shipped inside the dependency itself, at
  `node_modules/@superdoc/docx-engine/DOCX-ENGINE-LICENSE.md`, and it binds the
  person who installs the dependency. Its §3.1(d) forbids redistributing the
  engine, which is exactly why this package never contains it.
- Production or commercial use of the engine may require a commercial agreement
  with the vendor; see the license text and <https://www.superdoc.dev/>.

This project contains no SuperDoc code, no obfuscated engine code, and no copy of
any SuperDoc artifact. If SuperDoc is not installed, the plugin simply does not
offer the SuperDoc editor and falls back to its own text editor.

### Everything else

The annotation, split-view, collaboration, Markdown editor and Word text editor
implemented in `src/` are original work of this project. They use only browser
and Node built-ins (`CompressionStream` / `DecompressionStream`, `node:fs`,
`node:crypto`) and the React runtime provided by the host application.
