import {
    GestureRecognizer,
    FilesetResolver,
    DrawingUtils
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.js";

// --- State Management ---
const state = {
    screen: 'intro', // intro, topic, card, result
    topic: null,
    selectedCards: [],
    currentCardIndex: 0,
    gestureRecognizer: null,
    webcamRunning: false,
    lastGestureTime: 0
};

// --- DOM Elements ---
const screens = {
    intro: document.getElementById('intro-screen'),
    topic: document.getElementById('topic-screen'),
    card: document.getElementById('card-screen'),
    result: document.getElementById('result-screen')
};

const video = document.getElementById('webcam');
const carousel = document.getElementById('carousel');
const feedback = document.getElementById('gesture-feedback');
const debugCanvas = document.getElementById('debug-canvas');
const debugCtx = debugCanvas.getContext('2d');

// --- Debug Helpers ---
const dbg = {
    mpStatus: document.getElementById('dbg-mp-status'),
    camStatus: document.getElementById('dbg-cam-status'),
    frameCount: document.getElementById('dbg-frame-count'),
    handDetected: document.getElementById('dbg-hand-detected'),
    gesture: document.getElementById('dbg-gesture'),
    score: document.getElementById('dbg-score'),
    wristX: document.getElementById('dbg-wrist-x'),
    screen: document.getElementById('dbg-screen'),
};
let frameCount = 0;

function debugLog(msg) {
    console.log(`[DEBUG ${new Date().toLocaleTimeString()}] ${msg}`);
}

// --- Initialization ---
async function init() {
    debugLog("init() called");

    // 1. Camera
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 } });
        video.srcObject = stream;
        state.webcamRunning = true;
        dbg.camStatus.innerText = "✅ 已连接";
        dbg.camStatus.style.color = "#0f0";
        debugLog("Webcam connected successfully");
    } catch (err) {
        console.error("Webcam error:", err);
        dbg.camStatus.innerText = "❌ " + err.message;
        dbg.camStatus.style.color = "red";
        alert("请允许访问摄像头以使用手势控制功能。\n错误: " + err.message);
        return;
    }

    // 2. MediaPipe
    try {
        dbg.mpStatus.innerText = "正在加载WASM...";
        debugLog("Loading FilesetResolver...");

        const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm"
        );
        debugLog("FilesetResolver loaded, creating GestureRecognizer...");
        dbg.mpStatus.innerText = "正在加载模型...";

        state.gestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numHands: 1
        });

        dbg.mpStatus.innerText = "✅ 就绪";
        dbg.mpStatus.style.color = "#0f0";
        debugLog("GestureRecognizer created successfully!");
    } catch (err) {
        console.error("MediaPipe initialization failed:", err);
        dbg.mpStatus.innerText = "❌ " + err.message;
        dbg.mpStatus.style.color = "red";
        debugLog("MediaPipe FAILED: " + err.message);
    }

    // 3. Start detection loop once video is playing
    video.addEventListener('loadeddata', () => {
        debugLog("Video loadeddata fired. videoWidth=" + video.videoWidth + " videoHeight=" + video.videoHeight);
        // Match canvas size to video intrinsic size
        debugCanvas.width = video.videoWidth;
        debugCanvas.height = video.videoHeight;
        predictWebcam();
    });
}

// --- Navigation ---
function switchScreen(screenName) {
    debugLog(`switchScreen -> ${screenName}`);
    Object.values(screens).forEach(el => {
        el.classList.remove('active');
        el.classList.add('hidden');
    });

    const target = screens[screenName];
    target.classList.remove('hidden');
    requestAnimationFrame(() => {
        target.classList.add('active');
    });

    state.screen = screenName;
    dbg.screen.innerText = screenName;
}

// --- Event Listeners ---
document.getElementById('start-btn').addEventListener('click', () => {
    switchScreen('topic');
});

document.querySelectorAll('.topic-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const topic = e.currentTarget.dataset.topic;
        if (!topic) return;
        state.topic = topic;
        debugLog("Topic selected: " + state.topic);
        switchScreen('card');
        initCarousel();
    });
});

document.getElementById('restart-btn').addEventListener('click', () => {
    location.reload();
});

// --- Carousel ---
async function initCarousel() {
    try {
        const response = await fetch('assets/tarot-data.json');
        const cards = await response.json();
        state.deck = cards;

        carousel.innerHTML = '';
        const totalCards = cards.length;
        const radius = Math.round((200 / 2) / Math.tan(Math.PI / totalCards)) + 50;
        const angleStep = 360 / totalCards;

        cards.forEach((card, index) => {
            const el = document.createElement('div');
            el.className = 'card';
            el.style.backgroundImage = `url('${card.image}')`;
            el.dataset.index = index;
            const angle = index * angleStep;
            el.style.transform = `rotateY(${angle}deg) translateZ(${radius}px)`;
            carousel.appendChild(el);
        });

        state.radius = radius;
        updateCarousel();
        debugLog(`Carousel initialized: ${totalCards} cards, radius=${radius}`);
    } catch (err) {
        console.error("Failed to load deck:", err);
    }
}

function updateCarousel() {
    const angleStep = 360 / state.deck.length;
    const currentAngle = -state.currentCardIndex * angleStep;
    const r = state.radius || 400;
    carousel.style.transform = `translateZ(-${r}px) rotateY(${currentAngle}deg)`;

    document.querySelectorAll('.card').forEach((el, i) => {
        el.classList.toggle('selected', i === state.currentCardIndex);
    });
}

function rotateCarousel(direction) {
    const total = state.deck.length;
    if (direction === 'next') {
        state.currentCardIndex = (state.currentCardIndex + 1) % total;
    } else {
        state.currentCardIndex = (state.currentCardIndex - 1 + total) % total;
    }
    updateCarousel();
    debugLog(`Carousel rotated: ${direction}, now at index ${state.currentCardIndex}`);
}

function selectCurrentCard() {
    const card = state.deck[state.currentCardIndex];
    if (state.selectedCards.some(c => c.id === card.id)) {
        debugLog("Card already selected, skipping");
        return;
    }

    state.selectedCards.push(card);
    document.getElementById('selected-count').innerText = state.selectedCards.length;
    debugLog(`Card selected: ${card.name} (${state.selectedCards.length}/3)`);

    const cardEl = document.querySelector(`.card[data-index="${state.currentCardIndex}"]`);
    if (cardEl) cardEl.style.boxShadow = "0 0 50px #ffd700";

    if (state.selectedCards.length >= 3) {
        debugLog("All 3 cards selected! Transitioning to result...");
        switchScreen('result');
        renderSpread();
        performReading();
    }
}

// --- Gesture Detection ---
let lastVideoTime = -1;
let lastHandX = null;

function drawLandmarks(landmarks) {
    debugCtx.clearRect(0, 0, debugCanvas.width, debugCanvas.height);
    if (!landmarks || landmarks.length === 0) return;

    const hand = landmarks[0]; // First hand
    // Draw connections
    debugCtx.strokeStyle = '#00FF00';
    debugCtx.lineWidth = 2;

    // Draw each landmark point
    for (const point of hand) {
        const x = point.x * debugCanvas.width;
        const y = point.y * debugCanvas.height;
        debugCtx.beginPath();
        debugCtx.arc(x, y, 5, 0, 2 * Math.PI);
        debugCtx.fillStyle = '#FF0000';
        debugCtx.fill();
    }

    // Draw connections between fingers
    const connections = [
        [0,1],[1,2],[2,3],[3,4],       // thumb
        [0,5],[5,6],[6,7],[7,8],       // index
        [0,9],[9,10],[10,11],[11,12],  // middle
        [0,13],[13,14],[14,15],[15,16],// ring
        [0,17],[17,18],[18,19],[19,20] // pinky
    ];
    for (const [a, b] of connections) {
        const ax = hand[a].x * debugCanvas.width;
        const ay = hand[a].y * debugCanvas.height;
        const bx = hand[b].x * debugCanvas.width;
        const by = hand[b].y * debugCanvas.height;
        debugCtx.beginPath();
        debugCtx.moveTo(ax, ay);
        debugCtx.lineTo(bx, by);
        debugCtx.stroke();
    }
}

function handleGesture(gesture, landmarks) {
    const now = Date.now();
    const name = gesture.categoryName;
    const score = gesture.score;

    // Update debug panel
    dbg.gesture.innerText = name || "无";
    dbg.score.innerText = score ? score.toFixed(3) : "0";

    // Draw landmarks on canvas
    drawLandmarks(landmarks);

    // Only process gestures on card screen
    if (state.screen !== 'card') return;

    // 1. Static gesture for selection
    if (score > 0.6) {
        feedback.innerText = `手势: ${name} (${(score*100).toFixed(0)}%)`;

        if (name === 'Thumb_Up' || name === 'Closed_Fist') {
            if (now - state.lastGestureTime > 1500) {
                debugLog(`SELECT gesture: ${name} score=${score.toFixed(3)}`);
                selectCurrentCard();
                state.lastGestureTime = now;
            }
        }
    }

    // 2. Hand movement for rotation (track wrist X position)
    if (landmarks && landmarks.length > 0) {
        const wrist = landmarks[0][0];
        const currentX = wrist.x;
        dbg.wristX.innerText = currentX.toFixed(3);

        if (lastHandX !== null) {
            const diff = currentX - lastHandX;
            if (Math.abs(diff) > 0.04 && now - state.lastGestureTime > 400) {
                if (diff < 0) {
                    rotateCarousel('next');
                } else {
                    rotateCarousel('prev');
                }
                state.lastGestureTime = now;
            }
        }
        lastHandX = currentX;
    }
}

async function predictWebcam() {
    if (!state.gestureRecognizer) {
        debugLog("predictWebcam: gestureRecognizer is null, retrying in 1s...");
        setTimeout(predictWebcam, 1000);
        return;
    }
    if (!state.webcamRunning) {
        debugLog("predictWebcam: webcam not running, stopping loop");
        return;
    }

    const nowInMs = Date.now();
    if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        frameCount++;

        // Update frame count every 30 frames to avoid DOM thrashing
        if (frameCount % 30 === 0) {
            dbg.frameCount.innerText = frameCount;
        }

        try {
            const results = state.gestureRecognizer.recognizeForVideo(video, nowInMs);

            if (results.gestures && results.gestures.length > 0) {
                dbg.handDetected.innerText = "✅ 是";
                dbg.handDetected.style.color = "#0f0";
                handleGesture(results.gestures[0][0], results.landmarks);
            } else if (results.landmarks && results.landmarks.length > 0) {
                dbg.handDetected.innerText = "✅ 是 (无手势)";
                dbg.handDetected.style.color = "yellow";
                handleGesture({ categoryName: 'None', score: 0 }, results.landmarks);
            } else {
                dbg.handDetected.innerText = "❌ 否";
                dbg.handDetected.style.color = "red";
                dbg.gesture.innerText = "无";
                dbg.score.innerText = "0";
                dbg.wristX.innerText = "-";
                debugCtx.clearRect(0, 0, debugCanvas.width, debugCanvas.height);
                lastHandX = null; // Reset tracking when hand lost
            }
        } catch (err) {
            debugLog("recognizeForVideo error: " + err.message);
        }
    }

    window.requestAnimationFrame(predictWebcam);
}

async function performReading() {
    const readingContent = document.getElementById('reading-content');
    readingContent.innerHTML = '<p class="loading-text">正在连接宇宙能量...</p>';
    
    // Load API Key from config file
    let apiKey = null;
    try {
        const configResponse = await fetch('config.conf');
        const configText = await configResponse.text();
        const match = configText.match(/DEEPSEEK_API_KEY=(.+)/);
        if (match && match[1]) {
            apiKey = match[1].trim();
        }
    } catch (err) {
        console.warn("Could not load config file:", err);
    }

    if (!apiKey || apiKey === 'YOUR_API_KEY_HERE') {
        readingContent.innerHTML = `<p>⚠️ 未配置 DeepSeek API Key</p>
        <p>请编辑 <code>config.conf</code> 文件，填入你的 API Key:</p>
        <p><code>DEEPSEEK_API_KEY=your_key_here</code></p>`;
        return;
    }
    
    // Construct Prompt
    const cardsText = state.selectedCards.map((c, i) => 
        `第${i+1}张 (${['过去', '现在', '未来'][i]}): ${c.name}`
    ).join(', ');
    
    const prompt = `
    你是一位专业的塔罗牌占卜师。用户想咨询的方向是：${state.topic}。
    抽到的牌阵（时间流）如下：
    ${cardsText}
    
    请根据牌意和位置，结合用户的问题方向，给出一个神秘、准确且富有启发的解读。
    请分三段解读：
    1. 牌面分析
    2. 综合启示
    3. 行动建议
    `;

    // Call DeepSeek API
    try {
        const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: "deepseek-chat",
                messages: [
                    {"role": "system", "content": "你是一位神秘而智慧的塔罗占卜师。"},
                    {"role": "user", "content": prompt}
                ]
            })
        });

        if (!response.ok) throw new Error('API request failed');
        
        const data = await response.json();
        const content = data.choices[0].message.content;
        
        // Typewriter effect or simple HTML render
        readingContent.innerHTML = content.replace(/\n/g, '<br>');
        
    } catch (err) {
        console.error("Reading failed:", err);
        readingContent.innerHTML = `<p>宇宙信号连接中断... 请稍后再试。<br>错误信息: ${err.message}</p>`;
    }
}

// We need to track hand movement for "Swipe" because static gestures aren't enough for left/right
let lastHandX = null;

function handleGesture(gesture, landmarks) {
    const now = Date.now();
    // 1. Static Gestures for Selection
    const name = gesture.categoryName;
    const score = gesture.score;

    if (score > 0.6) {
        feedback.innerText = `检测到手势: ${name}`;
        
        if (name === 'Thumb_Up' || name === 'Closed_Fist') {
            if (now - state.lastGestureTime > 1500) { // Slower debounce for selection
                selectCurrentCard();
                state.lastGestureTime = now;
            }
        }
    }

    // 2. Dynamic Movement for Rotation (Swipe)
    if (landmarks && landmarks.length > 0) {
        const wrist = landmarks[0][0]; // Wrist landmark
        const currentX = wrist.x;

        if (lastHandX !== null) {
            const diff = currentX - lastHandX;
            // Sensitivity threshold
            if (Math.abs(diff) > 0.05) { 
                if (now - state.lastGestureTime > 500) { // Debounce rotation
                    if (diff < 0) {
                        // Hand moved Left -> Rotate Right (Next)
                        rotateCarousel('next');
                    } else {
                        // Hand moved Right -> Rotate Left (Prev)
                        rotateCarousel('prev');
                    }
                    state.lastGestureTime = now;
                }
            }
        }
        lastHandX = currentX;
    }
}

async function predictWebcam() {
    if (!state.gestureRecognizer) return;
    
    let nowInMs = Date.now();
    if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        const results = state.gestureRecognizer.recognizeForVideo(video, nowInMs);

        if (results.gestures.length > 0) {
            handleGesture(results.gestures[0][0], results.landmarks);
        } else if (results.landmarks && results.landmarks.length > 0) {
            // Even if no specific static gesture, track movement
             handleGesture({categoryName: 'None', score: 0}, results.landmarks);
        }
    }
    
    if (state.webcamRunning) {
        window.requestAnimationFrame(predictWebcam);
    }
}

// Run init
init();
