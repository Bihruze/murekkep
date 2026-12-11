# Mürekkep

An e-ink style book reader that is easy on the eyes. For macOS and Windows.

Neutral grey paper, no pure white or pure black, pages that curl like real paper, proper hyphenation, and everything you need while reading: dictionary, translation, notes and read-aloud. The interface is in Turkish.

## Download

| Platform | Download | Requirements |
|---|---|---|
| **macOS** | [Murekkep-Mac.zip](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Mac.zip) or the one-line installer below | Apple Silicon (M1 or later), macOS 13+ |
| **Windows** | [Installer (x64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Setup-x64.exe) · [Portable](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Portable-x64.exe) | Windows 10 / 11, 64-bit |
| **Windows on ARM** | [Installer (ARM64)](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Setup-arm64.exe) | Surface Pro X, Copilot+ PCs |

Older versions and all files: [Releases](https://github.com/Bihruze/murekkep/releases).

> [!NOTE]
> **About the security warning.** Mürekkep is a free, open-source project and is not yet signed with a paid Apple Developer ID or a Windows code-signing certificate. Because of this, macOS and Windows show a one-time warning the first time you open it. The warning only means the publisher is not registered with Apple or Microsoft; it does not mean anything harmful was found. The full source code is in this repository, and every release is built from it automatically by [GitHub Actions](https://github.com/Bihruze/murekkep/actions).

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
3. Mürekkep is installed for your user account (no administrator rights needed) and appears in the Start menu. EPUB, PDF, TXT and MD files open with it.

Prefer not to install anything? The [portable version](https://github.com/Bihruze/murekkep/releases/latest/download/Murekkep-Portable-x64.exe) runs directly from any folder.

### First steps

Drag a book (EPUB, PDF, TXT or Markdown) onto the window, or click **Kitap Ekle…** (*Add book*). Select a word to see its meaning, and click **Aa** for reading settings.

## Features

**Reading**
- EPUB, PDF, TXT and Markdown
- Single or two-page spread (with a book gutter), paper-curl page turns, optional e-ink flash
- Continuous scroll mode
- 8 typefaces (including bundled Literata and Atkinson Hyperlegible), font size, line spacing, column width, justification, hyphenation
- Book-wide page numbers, time left in chapter, resume where you left off

**Eye comfort**
- E-ink grey paper, paper brightness, warm light, text weight, paper texture
- Dark mode and themes (Mürekkep, sepia, custom; text contrast is always kept readable)
- Focus mode: the current paragraph stays sharp, the rest fades

**Navigation and notes**
- Table of contents, in-book search (accent-insensitive), bookmarks, highlights, notes and export

**Dictionary and translation**
- Select a word to see its meaning below the page. On macOS it uses the system dictionaries; on Windows it uses an offline dictionary bundled with the app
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

Details: [windows/WINDOWS.md](windows/WINDOWS.md).

## Privacy

- Your books and notes stay on your computer.
- API keys are stored only on your computer (encrypted on Windows) and are never handed to the interface.
- AI translation sends only the text you choose to translate, to the service you choose. If the free online dictionary is on, the word you select goes to Wiktionary / MyMemory; you can turn it off in settings.
- Scripts and network requests inside books are blocked.

## Project layout

- `main.swift`, `ext/*.swift`: macOS app (WKWebView)
- `web/`: the shared interface used by both platforms
- `windows/`: Electron version, uses `web/` unchanged

## License

MIT. Bundled fonts are under the SIL OFL 1.1; the Windows dictionary data comes from FreeDict (GPL-2.0+) and Wiktionary/WikDict (CC BY-SA). See [LICENSE](LICENSE).
