# Mürekkep

An e-ink style book reader that is easy on the eyes. For macOS and Windows.

Neutral grey paper, no pure white or pure black, pages that curl like real paper, proper hyphenation, and everything you need while reading: dictionary, translation, notes and read-aloud. The interface is in Turkish.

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

## Install

### macOS (13 or later, Apple Silicon)

Download `Murekkep-mac-arm64.zip` from [Releases](https://github.com/Bihruze/murekkep/releases), unzip it and move `Mürekkep.app` to Applications. The app is not notarized by Apple, so the first time macOS will say it cannot verify the app: right-click the app → Open → Open (or System Settings → Privacy & Security → "Open Anyway").

Or build it yourself:

```sh
git clone https://github.com/Bihruze/murekkep.git
cd murekkep
./build.sh            # installs to ~/Applications/Mürekkep.app
```

Requires the Xcode Command Line Tools (`xcode-select --install`).

### Windows

Download the installer (`Murekkep-Setup-….exe`) or the portable build from [Releases](https://github.com/Bihruze/murekkep/releases). The app is not code-signed, so Windows SmartScreen may warn you: choose "More info" → "Run anyway".

To run from source (Node 20+):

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
