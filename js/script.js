import {
    GestureRecognizer,
    FilesetResolver,
    DrawingUtils
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.js";

// --- Configuration ---
const GESTURE_CONFIG = {
    // Confidence thresholds (0.0 - 1.0)
    BRAKE_CONFIDENCE: 0.80,      // Open_Palm to brake
    SELECT_CONFIDENCE: 0.78,     // Thumb_Up/Closed_Fist to select
    MOVEMENT_MIN_CONFIDENCE: 0.5, // Minimum confidence to track hand movement
    
    // Movement sensitivity
    MOVEMENT_THRESHOLD: 0.025,    // Minimum hand displacement to trigger rotation (increased from 0.015)
    MOVEMENT_COOLDOWN: 100,       // Milliseconds between movement impulses
    
    // Selection
    SELECT_COOLDOWN: 1500,        // Milliseconds between selections
    POST_SELECT_COOLDOWN: 3000,   // Milliseconds to wait after selecting a card before allowing next selection
    VELOCITY_THRESHOLD: 1,        // Max velocity to allow selection (cards must be stable)
};

// --- State Management ---
const state = {
    screen: 'intro', // intro, topic, card, result
    topic: null,
    selectedCards: [],
    currentCardIndex: 0,
    gestureRecognizer: null,
    webcamRunning: false,
    lastGestureTime: 0,
    // Momentum carousel
    carouselAngle: 0,       // Current continuous angle
    carouselVelocity: 0,    // Angular velocity (degrees per frame)
    friction: 0.96,         // Normal deceleration
    braking: false,         // Open_Palm braking active
    angleStep: 0,           // Degrees per card
    isSelecting: false,     // Lock during card reveal animation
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
let debugMode = false;

function debugLog(msg) {
    if (debugMode) {
        console.log(`[DEBUG ${new Date().toLocaleTimeString()}] ${msg}`);
    }
}

// --- Debug Toggle ---
document.getElementById('debug-toggle').addEventListener('click', () => {
    debugMode = !debugMode;
    document.body.classList.toggle('debug-mode', debugMode);
});

// --- Dynamic Starfield Canvas ---
function initStarfield() {
    const canvas = document.createElement('canvas');
    canvas.id = 'star-canvas';
    canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;';
    document.getElementById('starfield').appendChild(canvas);
    
    const ctx = canvas.getContext('2d');
    let stars = [];
    
    function resize() {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        generateStars();
    }
    
    function generateStars() {
        stars = [];
        const count = Math.floor((canvas.width * canvas.height) / 2000); // ~1 star per 2000px²
        for (let i = 0; i < count; i++) {
            stars.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height,
                r: Math.random() * 1.5 + 0.3,
                baseAlpha: Math.random() * 0.6 + 0.2,
                speed: Math.random() * 0.02 + 0.005, // Twinkle speed
                phase: Math.random() * Math.PI * 2,
                // Occasional cyan/purple tinted star
                color: Math.random() < 0.15 
                    ? (Math.random() < 0.5 ? '0,255,204' : '180,140,255')
                    : '255,255,255'
            });
        }
    }
    
    function drawStars(time) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const s of stars) {
            const alpha = s.baseAlpha + Math.sin(time * s.speed + s.phase) * 0.3;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${s.color},${Math.max(0, Math.min(1, alpha))})`;
            ctx.fill();
            
            // Glow for larger/brighter stars
            if (s.r > 1.2) {
                ctx.beginPath();
                ctx.arc(s.x, s.y, s.r * 3, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(${s.color},${alpha * 0.15})`;
                ctx.fill();
            }
        }
        requestAnimationFrame(drawStars);
    }
    
    window.addEventListener('resize', resize);
    resize();
    requestAnimationFrame(drawStars);
}

initStarfield();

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
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
        );
        debugLog("FilesetResolver loaded, creating GestureRecognizer...");
        dbg.mpStatus.innerText = "正在加载模型...";

        state.gestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-tasks/gesture_recognizer/gesture_recognizer.task",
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

    // 3. Start detection loop
    // The 'loadeddata' event may have already fired while we were loading MediaPipe.
    // So check video.readyState directly as well.
    if (video.readyState >= 2) {
        debugLog("Video already ready (readyState=" + video.readyState + "), starting loop immediately.");
        debugCanvas.width = video.videoWidth;
        debugCanvas.height = video.videoHeight;
        predictWebcam();
    } else {
        debugLog("Waiting for video loadeddata event...");
        video.addEventListener('loadeddata', () => {
            debugLog("Video loadeddata fired. videoWidth=" + video.videoWidth + " videoHeight=" + video.videoHeight);
            debugCanvas.width = video.videoWidth;
            debugCanvas.height = video.videoHeight;
            predictWebcam();
        });
    }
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
        // Shuffle and assign upright/reversed randomly
        state.deck = shuffleArray([...cards]).map(card => ({
            ...card,
            reversed: Math.random() < 0.5
        }));

        carousel.innerHTML = '';
        const totalCards = state.deck.length;
        const radius = Math.round((200 / 2) / Math.tan(Math.PI / totalCards)) + 50;
        state.angleStep = 360 / totalCards;

        state.deck.forEach((card, index) => {
            const el = document.createElement('div');
            el.className = 'card';
            el.dataset.index = index;
            const angle = index * state.angleStep;
            el.style.transform = `rotateY(${angle}deg) translateZ(${radius}px)`;
            carousel.appendChild(el);
        });

        state.radius = radius;
        state.carouselAngle = 0;
        state.carouselVelocity = 0;
        updateCarouselSmooth();
        startCarouselLoop();
        debugLog(`Carousel initialized: ${totalCards} cards, radius=${radius}`);
    } catch (err) {
        console.error("Failed to load deck:", err);
    }
}

function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// Smooth continuous carousel update (called every frame)
function updateCarouselSmooth() {
    const r = state.radius || 400;
    carousel.style.transform = `translateZ(-${r}px) rotateY(${state.carouselAngle}deg)`;

    // Derive which card index is currently facing front
    const total = state.deck.length;
    const normalizedAngle = (((-state.carouselAngle) % 360) + 360) % 360;
    state.currentCardIndex = Math.round(normalizedAngle / state.angleStep) % total;

    // Highlight current card
    document.querySelectorAll('.card').forEach((el, i) => {
        el.classList.toggle('current', i === state.currentCardIndex);
    });
}

function startCarouselLoop() {
    function tick() {
        if (state.screen !== 'card') return;

        // Apply friction
        const currentFriction = state.braking ? 0.85 : state.friction;
        state.carouselVelocity *= currentFriction;

        // Stop if velocity is negligible
        if (Math.abs(state.carouselVelocity) < 0.05) {
            state.carouselVelocity = 0;
            // Snap to nearest card
            const targetAngle = -state.currentCardIndex * state.angleStep;
            state.carouselAngle += (targetAngle - state.carouselAngle) * 0.15;
        } else {
            state.carouselAngle += state.carouselVelocity;
        }

        updateCarouselSmooth();
        requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
}

function selectCurrentCard() {
    if (state.isSelecting) return;
    const card = state.deck[state.currentCardIndex];
    if (state.selectedCards.some(c => c.id === card.id)) {
        debugLog("Card already selected, skipping");
        return;
    }

    state.isSelecting = true;
    // Stop carousel completely
    state.carouselVelocity = 0;

    const cardInfo = { ...card };
    state.selectedCards.push(cardInfo);
    document.getElementById('selected-count').innerText = state.selectedCards.length;
    const positionText = cardInfo.reversed ? '逆位' : '正位';
    debugLog(`Card selected: ${cardInfo.name} (${positionText}) (${state.selectedCards.length}/3)`);

    // Trigger flip animation on the carousel card
    const cardEl = document.querySelector(`.card[data-index="${state.currentCardIndex}"]`);
    if (cardEl) {
        cardEl.classList.add('revealing');
        // After half-flip (card edge), swap to face
        setTimeout(() => {
            cardEl.style.backgroundImage = `url('${cardInfo.image}')`;
            cardEl.classList.remove('revealing');
            cardEl.classList.add('revealed');
        }, 400); // Half of 0.8s animation
    }

    // Add to selected strip
    addToSelectedStrip(cardInfo, state.selectedCards.length);

    // Unlock after animation and enforce post-selection cooldown
    setTimeout(() => {
        state.isSelecting = false;
        // Set lastGestureTime to enforce cooldown period before next selection
        state.lastGestureTime = Date.now();
        
        if (state.selectedCards.length >= 3) {
            debugLog("All 3 cards selected! Transitioning to result...");
            setTimeout(() => {
                switchScreen('result');
                renderSpread();
                performReading();
            }, 1000);
        } else {
            // Show feedback to wait before next selection
            feedback.innerText = `等待 ${GESTURE_CONFIG.POST_SELECT_COOLDOWN / 1000} 秒后可选择下一张...`;
            setTimeout(() => {
                feedback.innerText = '等待手势...';
            }, GESTURE_CONFIG.POST_SELECT_COOLDOWN);
        }
    }, 1200);
}

function addToSelectedStrip(card, count) {
    const strip = document.getElementById('selected-strip');
    const positions = ['过去', '现在', '未来'];
    const positionText = card.reversed ? '逆位' : '正位';

    const item = document.createElement('div');
    item.className = 'strip-item';
    item.innerHTML = `
        <div class="strip-card-img ${card.reversed ? 'reversed-img' : ''}"
             style="background-image: url('${card.image}')"></div>
        <div class="strip-label">
            <span class="strip-position">${positions[count - 1]}</span>
            <span class="strip-name">${card.name}</span>
            <span class="strip-orientation ${card.reversed ? 'strip-reversed' : 'strip-upright'}">${positionText}</span>
        </div>
    `;
    strip.appendChild(item);
}

function renderSpread() {
    const spreadContainer = document.getElementById('spread-display');
    spreadContainer.innerHTML = '';
    const positions = ['过去', '现在', '未来'];

    state.selectedCards.forEach((card, index) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'spread-card-wrapper';

        const img = document.createElement('div');
        img.className = 'spread-card-img';
        img.style.backgroundImage = `url('${card.image}')`;
        if (card.reversed) {
            img.classList.add('reversed-img');
        }

        const positionText = card.reversed ? '逆位' : '正位';
        const label = document.createElement('p');
        label.innerHTML = `${positions[index]}<br>${card.name}<br><span class="${card.reversed ? 'strip-reversed' : 'strip-upright'}">${positionText}</span>`;

        wrapper.appendChild(img);
        wrapper.appendChild(label);
        spreadContainer.appendChild(wrapper);
    });
}

// --- Gesture Detection ---
let lastVideoTime = -1;
let lastHandX = null;
let lastMovementTime = 0; // Track last movement impulse time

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
    if (state.isSelecting) return; // Lock during reveal

    // 1. Open_Palm = brake (HIGH confidence required)
    if (score >= GESTURE_CONFIG.BRAKE_CONFIDENCE && name === 'Open_Palm') {
        state.braking = true;
        feedback.innerText = `✋ 停牌中... (${(score*100).toFixed(0)}%)`;
    } else {
        state.braking = false;
    }

    // 2. Static gesture for selection (only Closed_Fist)
    if (score >= GESTURE_CONFIG.SELECT_CONFIDENCE && name === 'Closed_Fist') {
        // Check if still in cooldown period
        const cooldownRemaining = GESTURE_CONFIG.POST_SELECT_COOLDOWN - (now - state.lastGestureTime);
        if (cooldownRemaining > 0) {
            feedback.innerText = `请等待 ${Math.ceil(cooldownRemaining / 1000)} 秒...`;
            return;
        }
        
        feedback.innerText = `手势: ${name} (${(score*100).toFixed(0)}%)`;
        if (now - state.lastGestureTime > GESTURE_CONFIG.SELECT_COOLDOWN) {
            // Only select when carousel is nearly stopped
            if (Math.abs(state.carouselVelocity) < GESTURE_CONFIG.VELOCITY_THRESHOLD) {
                debugLog(`SELECT gesture: ${name} score=${score.toFixed(3)}`);
                selectCurrentCard();
                state.lastGestureTime = now;
            } else {
                feedback.innerText = `请等待牌停稳后再选择... (vel=${state.carouselVelocity.toFixed(1)})`;
            }
        }
    }

    // 3. Hand movement -> add velocity impulse
    // Require minimum confidence to avoid noise
    if (landmarks && landmarks.length > 0 && (score >= GESTURE_CONFIG.MOVEMENT_MIN_CONFIDENCE || name === 'None')) {
        const wrist = landmarks[0][0];
        const currentX = wrist.x;
        dbg.wristX.innerText = currentX.toFixed(3);

        if (lastHandX !== null && now - lastMovementTime > GESTURE_CONFIG.MOVEMENT_COOLDOWN) {
            const diff = currentX - lastHandX;
            // Only add impulse if movement is significant
            if (Math.abs(diff) > GESTURE_CONFIG.MOVEMENT_THRESHOLD) {
                // Camera is mirrored: raw x increasing = user hand moving left visually
                const impulse = diff * 80; // Scale to degrees
                state.carouselVelocity += impulse;
                // Clamp max velocity
                state.carouselVelocity = Math.max(-15, Math.min(15, state.carouselVelocity));
                lastMovementTime = now;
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
    readingContent.innerHTML = ''; // Start with empty content
    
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
        readingContent.innerHTML = `<p class="visible">⚠️ 未配置 DeepSeek API Key</p>
        <p class="visible">请编辑 <code>config.conf</code> 文件，填入你的 API Key:</p>
        <p class="visible"><code>DEEPSEEK_API_KEY=your_key_here</code></p>`;
        return;
    }
    
    // Construct Prompt
    const cardsText = state.selectedCards.map((c, i) => {
        const pos = c.reversed ? '逆位' : '正位';
        return `第${i+1}张 (${['过去', '现在', '未来'][i]}): ${c.name} (${pos})`;
    }).join(', ');
    
    const prompt = `
    你是一位专业的塔罗牌占卜师。用户想咨询的方向是：${state.topic}。
    抽到的牌阵（时间流）如下：
    ${cardsText}
    
    请注意区分正位和逆位的含义差异。
    请根据牌意和位置，结合用户的问题方向，给出一个神秘、准确且富有启发的解读。
    请分三段解读：
    1. 牌面分析（逐张分析每张牌的正位/逆位含义）
    2. 综合启示
    3. 行动建议
    
    重要：请以纯文本的形式给出，不要使用任何markdown格式（如**、##等）和emoji表情符号。
    `;

    // Call DeepSeek API with streaming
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
                ],
                stream: true // Enable streaming
            })
        });

        if (!response.ok) throw new Error('API request failed');
        
        // Read streaming response
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentP = document.createElement('p');
        readingContent.appendChild(currentP);
        let charIndex = 0; // Track character index for staggered animation
        
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            // Decode chunk
            buffer += decoder.decode(value, { stream: true });
            
            // Split by newlines and process SSE messages
            const lines = buffer.split('\n');
            buffer = lines.pop(); // Keep incomplete line in buffer
            
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const data = line.slice(6);
                    if (data === '[DONE]') continue;
                    
                    try {
                        const json = JSON.parse(data);
                        const content = json.choices[0]?.delta?.content;
                        
                        if (content) {
                            // Process each character
                            for (let i = 0; i < content.length; i++) {
                                const char = content[i];
                                
                                // Check for newline
                                if (char === '\n') {
                                    // Skip empty paragraphs
                                    if (currentP.textContent.trim().length > 0) {
                                        currentP = document.createElement('p');
                                        readingContent.appendChild(currentP);
                                        charIndex = 0; // Reset for new paragraph
                                    }
                                } else {
                                    // Wrap character in span with fade-in animation
                                    const span = document.createElement('span');
                                    span.textContent = char;
                                    span.className = 'fade-char';
                                    span.style.animationDelay = `${charIndex * 0.03}s`; // 30ms delay per character
                                    currentP.appendChild(span);
                                    charIndex++;
                                }
                            }
                            
                            // Auto-scroll to bottom
                            readingContent.scrollTop = readingContent.scrollHeight;
                        }
                    } catch (e) {
                        console.warn('Failed to parse SSE data:', e);
                    }
                }
            }
        }
        
    } catch (err) {
        console.error("Reading failed:", err);
        readingContent.innerHTML = `<p class="visible">宇宙信号连接中断... 请稍后再试。<br>错误信息: ${err.message}</p>`;
    }
}

// Run init
init();
