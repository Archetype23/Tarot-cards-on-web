# AI Tarot Reader (AI 塔罗占卜)

A web-based Tarot reading application controlled by hand gestures, powered by Google MediaPipe and DeepSeek AI.

## Features
- **Gesture Control**: 
  - 👋 **Wave Hand Left/Right**: Rotate the Tarot carousel.
  - 👍 **Thumb Up / Fist**: Select a card.
- **3D Carousel**: Immersive card selection experience.
- **AI Interpretation**: Uses DeepSeek API to interpret the selected spread (Past, Present, Future).

## How to Run

1. **Clone the repository**:
   ```bash
   git clone <repository-url>
   ```

2. **Serve the files**:
   Due to browser security restrictions (CORS) with ES Modules and Webcam access, you cannot simply open `index.html` file directly. You must use a local server.
   
   If you have Python installed:
   ```bash
   python -m http.server
   ```
   Or with Node.js:
   ```bash
   npx http-server
   ```

3. **Open in Browser**:
   Visit `http://localhost:8000` (or the port shown by your server).

4. **API Key Setup**:
   Open `js/script.js` and locate the `performReading` function. Replace `'YOUR_DEEPSEEK_API_KEY'` with your actual DeepSeek API Key.

## Tech Stack
- **Frontend**: Vanilla HTML5, CSS3, JavaScript (ES6+)
- **Computer Vision**: [MediaPipe Gesture Recognizer](https://developers.google.com/mediapipe/solutions/vision/gesture_recognizer)
- **AI Model**: DeepSeek Chat API
- **Assets**: Rider-Waite Tarot Deck (Public Domain)

## Commit History
- `feat(init)`: Project structure and assets.
- `feat(logic)`: Carousel, gestures, and AI integration.
