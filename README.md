# Mürekkep

An e-ink style book reader that is easy on the eyes. For macOS, Windows and Linux.

Neutral grey paper, no pure white or pure black, pages that curl like real paper, proper hyphenation, and everything you need while reading: dictionary, translation, notes and read-aloud. The interface is in Turkish.

## Download

| Platform | Download | Requirements |
|---|---|---|
| **macOS** | [Murekkep-Mac.zip](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Mac.zip) or the one-line installer below | Apple Silicon (M1 or later), macOS 13+ |
| **Windows** | [Installer (x64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Setup-x64.exe) · [Portable](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Portable-x64.exe) | Windows 10 / 11, 64-bit |
| **Windows on ARM** | [Installer (ARM64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Setup-arm64.exe) | Surface Pro X, Copilot+ PCs |
| **Linux** | [AppImage (x86-64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-x86_64.AppImage) · [.deb](https://github.com/Bihruze/murekkep/releases/latest/download/murekkep_amd64.deb) · [.tar.gz](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-x64.tar.gz) | 64-bit; the .deb for Ubuntu 22.04+ / Debian 12+, the AppImage for most other distributions |
| **Linux on ARM** | [AppImage (ARM64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-arm64.AppImage) · [.deb](https://github.com/Bihruze/murekkep/releases/latest/download/murekkep_arm64.deb) · [.tar.gz](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-arm64.tar.gz) | 64-bit ARM (aarch64) |

Older versions and all files: [Releases](https://github.com/Bihruze/murekkep/releases).

> [!NOTE]
> **About the security warning.** Mürekkep is a free, open-source project and is not yet signed with a paid Apple Developer ID or a Windows code-signing certificate. Because of this, macOS and Windows show a one-time warning the first time you open it. The warning only means the publisher is not registered with Apple or Microsoft; it does not mean anything harmful was found. The full source code is in this repository, and every release is built from it automatically by [GitHub Actions](https://github.com/Bihruze/murekkep/actions). The Linux packages are not signed either (no signed apt repository); Linux shows no warning for this.

### Install on macOS

**Recommended: one-line installer (no warning)**

Open **Terminal** (Applications → Utilities), paste the line below and press Return. It downloads the latest release, installs it in Applications and opens it:

```sh
curl -fsSL https://raw.githubusercontent.com/Bihruze/murekkep/main/install.sh | bash
```

You can [read the script](install.sh) before running it. Run the same line again later to update.

**Or install from the zip**

1. Download [Murekkep-Mac.zip](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Mac.zip) and double-click it.
2. Drag **Mürekkep** into your **Applications** folder.
3. Open Mürekkep. macOS says *"Apple could not verify 'Mürekkep' is free of malware…"*. Click **Done**.
4. Open **System Settings → Privacy & Security**, scroll down to the message about Mürekkep and click **Open Anyway**. Confirm with your password or Touch ID.

Mürekkep now opens normally. You only need to do this once.

### Install on Windows

1. Download the [installer](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Setup-x64.exe) and run it.
2. If Windows shows *"Windows protected your PC"*, click **More info** → **Run anyway**.
3. Mürekkep is installed for your user account (no administrator rights needed) and appears in the Start menu. EPUB, PDF, TXT, MD, MOBI/AZW3, FB2, DOCX, ODT, RTF, HTMLZ and CBZ/CBT files open with it.

Prefer not to install anything? The [portable version](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Portable-x64.exe) runs directly from any folder.

### Install on Linux

**Ubuntu, Debian, Linux Mint, Pop!_OS… (.deb, recommended there)**

Download [murekkep_amd64.deb](https://github.com/Bihruze/murekkep/releases/latest/download/murekkep_amd64.deb) (on ARM: [murekkep_arm64.deb](https://github.com/Bihruze/murekkep/releases/latest/download/murekkep_arm64.deb)) and install it from a terminal in your Downloads folder:

```sh
sudo apt install ./murekkep_amd64.deb
```

Mürekkep appears in your applications menu, and e-book files (EPUB, PDF, TXT, MD, MOBI, AZW3, FB2, DOCX, ODT, RTF, CBZ…) offer it under **Open With**. Remove it with `sudo apt remove murekkep`. The .deb does not add an update source: install a newer .deb the same way to update.

**Any distribution (AppImage)**

1. Download [Murekkep-Linux-x86_64.AppImage](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-x86_64.AppImage) (on ARM: [Murekkep-Linux-arm64.AppImage](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-arm64.AppImage)).
2. Make it executable: right-click → **Properties** → **Allow executing file as program**, or `chmod +x Murekkep-Linux-x86_64.AppImage`.
3. Double-click it (or run `./Murekkep-Linux-x86_64.AppImage`).

If it does not start, your system is missing FUSE 2: `sudo apt install libfuse2t64` (Ubuntu 24.04+) or `sudo apt install libfuse2` (Ubuntu 22.04), or start it without FUSE: `./Murekkep-Linux-x86_64.AppImage --appimage-extract-and-run`.

Prefer a plain folder? Unpack the [.tar.gz](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Linux-x64.tar.gz) anywhere and run `./murekkep` inside it.

More details (sandbox, data folder, building): [windows/LINUX.md](windows/LINUX.md).

### First steps

Drag a book (any of the formats below) onto the window, or click **Kitap Ekle…** (*Add book*). Select a word to see its meaning, and click **Aa** for reading settings.

## Features

**Reading**
- EPUB, PDF, TXT and Markdown
- Also opens Kindle MOBI / AZW3 / AZW / PRC (DRM-free only), FictionBook FB2 / FB2.ZIP / FBZ, Word DOCX, OpenDocument ODT / FODT, RTF, HTML / XHTML / HTMLZ, and comics CBZ / CBT. These are converted to EPUB on import, on your computer; the library card keeps the original format label (e.g. "MOBI", "DOCX")
- Not supported: DRM-protected books (Kindle, Adobe), KFX, old Word .doc, and RAR / 7-Zip comics (CBR / CB7); Mürekkep tells you why and how to convert them
- Fixed-layout books and comics (EPUB `pre-paginated`, CBZ): one page per screen, scaled to fit, real two-page spreads, right-to-left page order for manga
- Single or two-page spread (with a book gutter), paper-curl page turns, optional e-ink flash
- Continuous scroll mode
- 8 typefaces (including bundled Literata and Atkinson Hyperlegible), font size, line spacing, column width, justification, hyphenation
- Book-wide page numbers, time left in chapter, resume where you left off

**Eye comfort**
- E-ink grey paper, paper brightness, warm light, text weight, paper texture
- Dark mode and themes (Mürekkep, sepia, custom; text contrast is always kept readable)
- Focus mode: the current paragraph stays sharp, the rest fades
- Keeps the screen on while you read, so it doesn't dim or lock mid-page; it lets go after a few idle minutes (5 / 10 / 30 min or never)

**Navigation and notes**
- Table of contents, in-book search (accent-insensitive), bookmarks, highlights, notes and export

**Dictionary and translation**
- Select a word to see its meaning below the page. On macOS it uses the system dictionaries; on Windows and Linux it uses an offline dictionary bundled with the app
- Free online dictionary and translation, no API key needed (Wiktionary + MyMemory)
- Select a sentence and press "文A" to see its translation in a bubble
- Page-by-page AI translation with your own API key (Anthropic Claude, Google Gemini, OpenAI and OpenAI-compatible services): 65 languages, model selection. Translations are stored permanently and never billed twice
- Vocabulary notebook

**Library**
- Bookshelf with covers, "Continue reading", Reading / To read / Finished shelves, sorting and search
- Drag covers to reorder or to move books between shelves
- Folder watch: books dropped into a chosen folder appear on the shelf automatically
- Reading statistics, daily goal and streak

**Read aloud**: system voices with speed and voice selection; turns the page by itself.

## Build from source

**macOS** (Xcode Command Line Tools: `xcode-select --install`):

```sh
git clone https://github.com/Bihruze/murekkep.git
cd murekkep
./build.sh            # installs to ~/Applications/Mürekkep.app
```

**Windows** (Node 20+):

```sh
cd windows
npm install
npx electron .
```

**Linux** (Node 20+): the same Electron app; run it the same way, or build the packages with `npm run dist:linux` (AppImage, .deb, .tar.gz).

Details: [windows/WINDOWS.md](windows/WINDOWS.md), [windows/LINUX.md](windows/LINUX.md).

## Privacy

- Your books and notes stay on your computer.
- API keys are stored only on your computer (encrypted on Windows) and are never handed to the interface.
- AI translation sends only the text you choose to translate, to the service you choose. If the free online dictionary is on, the word you select goes to Wiktionary / MyMemory; you can turn it off in settings.
- Scripts and network requests inside books are blocked.

## Project layout

- `main.swift`, `ext/*.swift`: macOS app (WKWebView)
- `web/`: the shared interface used by both platforms
- `windows/`: Electron version (Windows and Linux), uses `web/` unchanged

## License

MIT. Bundled fonts are under the SIL OFL 1.1; the Windows dictionary data comes from FreeDict (GPL-2.0+) and Wiktionary/WikDict (CC BY-SA). See [LICENSE](LICENSE).
