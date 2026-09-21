# ✨ Magic Air Studio Pro
### AI Gesture Drawing Experience
**"Create Art Using Only Your Hand."**

A browser-based, AI-powered air-drawing studio. Show your webcam one hand, lift a finger, and paint glowing neon strokes in mid-air — no mouse, no backend, no install.

---

## 📖 Project Overview

Magic Air Studio Pro turns your webcam into a magic wand. Using Google's **MediaPipe Hands** model running entirely client-side, the app tracks 21 landmarks on a single hand in real time and translates finger gestures into drawing commands — draw, erase, pause, resume, clear, and screenshot — all without touching your mouse or keyboard.

The app is a single static site (HTML/CSS/JS). There is no server, no database, and no build step: open `index.html` and it runs.

---

## 🚀 Features

- **Real-time AI hand tracking** — 21-point landmark skeleton with confidence score, rendered live over your camera feed.
- **Gesture-controlled drawing** — smooth, interpolated glowing strokes that follow your index fingertip at up to 60 FPS.
- **8 solid colors + Rainbow Mode**, each with an animated selection state.
- **4 brush sizes** with an animated live-size preview.
- **8 special effect modes**: Neon, Rainbow, Galaxy, Fire, Ice, Electric, Smoke, and Magic Dust — each with a unique particle system.
- **Two-finger eraser** with a soft, feathered circular eraser.
- **Thumbs-up to clear**, with an animated confirmation dialog and confetti burst.
- **Save as high-resolution PNG**, with an animated success toast.
- **One-tap / one-gesture screenshot capture**.
- **Full gesture set**: draw, erase, pause, resume, clear, screenshot.
- **Soft, generative sound design** via the Web Audio API — no audio files required.
- **Ambient generative background music** you can toggle on/off.
- **AI welcome voice** on load, via the Web Speech API.
- **Live stats**: total strokes, time spent drawing, colors used, drawing distance.
- **Live clock, FPS counter, fullscreen toggle, light/dark theme switch.**
- **Fully responsive** — works down to phones, with a touch/landscape-friendly layout.
- **Graceful error handling** for blocked, missing, or slow cameras.
- **Animated glassmorphic UI** throughout — floating cards, glowing buttons, drifting background orbs and particles.

---

## 🛠️ Technologies

| Layer | Tech |
|---|---|
| Structure | HTML5 |
| Styling | CSS3 (custom properties, glassmorphism, keyframe animation) |
| Logic | Vanilla JavaScript (ES6+) |
| Hand tracking | [MediaPipe Hands](https://developers.google.com/mediapipe) (via CDN) |
| Rendering | Canvas API (layered canvases: drawing, particle FX, skeleton, background, confetti) |
| Audio | Web Audio API + Web Speech API |

No frameworks, no bundlers, no backend, no database.

---

## 💻 Installation

There is nothing to install. Clone or download the project folder:

```
magic-air-studio/
├── index.html
├── style.css
├── script.js
├── assets/
│   ├── icons/
│   └── sounds/
└── README.md
```

MediaPipe's Hands, Camera, and Drawing utility scripts are loaded from a public CDN (`jsdelivr.net`) inside `index.html` — an internet connection is required on first load for these to fetch.

---

## ▶️ How to Run

1. Open `index.html` in a modern browser (Chrome, Edge, or Firefox recommended) — either by double-clicking it, or by serving the folder with any static server, e.g.:
   ```bash
   npx serve .
   ```
2. Allow camera access when prompted.
3. Wait for the boot sequence (~3 seconds) — then show the camera your hand and start drawing!

> **Note:** Some browsers restrict camera access on `file://` pages. If the camera doesn't start, serve the folder locally (`npx serve .`, `python3 -m http.server`, etc.) and open it via `http://localhost`.

---

## ✋ Gesture Controls

| Gesture | Action |
|---|---|
| ☝️ Index finger only | Draw |
| ✌️ Two fingers together | Erase |
| ✌️ Two fingers spread (victory) | Take a screenshot |
| ✊ Closed fist | Pause drawing |
| ✋ Open palm | Resume drawing |
| 👍 Thumbs up (held) | Open "Clear Canvas?" confirmation |

### Keyboard Shortcuts
| Key | Action |
|---|---|
| `S` | Save canvas as PNG |
| `V` | Take a screenshot |
| `C` | Open clear-canvas confirmation |
| `M` | Toggle background music |
| `F` | Toggle fullscreen |
| `1`–`4` | Select brush size |

---

## 🔭 Future Improvements

- Two-hand support for multi-touch style gestures (pinch-to-zoom the canvas, two-hand shapes).
- Custom gesture recorder so users can train their own shortcuts.
- Cloud gallery to save and share artwork (would require a backend).
- Pressure-like brush dynamics based on drawing speed.
- WebGL-based particle rendering for even richer effect modes on high-end devices.

---

## 📄 License

Released for educational use. Free to use, modify, and extend for coursework, portfolios, and non-commercial projects.

---

## 👤 Developer

**Pranav Pandiri**
B.Tech Student, 


Built as a showcase of real-time computer vision and creative front-end engineering, entirely in the browser.
