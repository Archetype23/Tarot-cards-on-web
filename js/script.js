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

// --- Initialization ---
async function init() {
    // Check webcam permission early
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        video.srcObject = stream;
        state.webcamRunning = true;
    } catch (err) {
        console.error("Webcam error:", err);
        alert("请允许访问摄像头以使用手势控制功能。");
    }

        // Initialize MediaPipe Gesture Recognizer
    try {
        const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm"
        );
        
        state.gestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numHands: 1 // Only need one hand for control
        });
        
        console.log("Gesture Recognizer initialized!");
    } catch (err) {
        console.error("MediaPipe initialization failed:", err);
        alert("手势识别组件加载失败，请检查网络连接或稍后重试。");
    }

    // Start detection loop
    video.addEventListener('loadeddata', predictWebcam);
}

// --- Navigation ---
function switchScreen(screenName) {
    console.log(`Switching to screen: ${screenName}`);
    // Hide all
    Object.values(screens).forEach(el => {
        el.classList.remove('active');
        el.classList.add('hidden'); // Remove timeout to prevent flashing/race conditions
    });
    
    // Show target
    const target = screens[screenName];
    target.classList.remove('hidden');
    // Small delay to allow display:block to apply before opacity transition
    requestAnimationFrame(() => {
        target.classList.add('active');
    });
    
    state.screen = screenName;
}

// --- Event Listeners ---
document.getElementById('start-btn').addEventListener('click', () => {
    switchScreen('topic');
});

document.querySelectorAll('.topic-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        // Use currentTarget to ensure we get the button element, not a child
        const topic = e.currentTarget.dataset.topic;
        if (!topic) return;
        
        state.topic = topic;
        console.log("Topic selected:", state.topic);
        
        switchScreen('card');
        // Initialize carousel here
        initCarousel();
    });
});

// --- Logic Placeholders ---
async function initCarousel() {
    try {
        const response = await fetch('assets/tarot-data.json');
        const cards = await response.json();
        state.deck = cards;
        
        carousel.innerHTML = '';
        const totalCards = cards.length;
        // Calculate radius based on card width (200px) and count to prevent overlap
        const radius = Math.round((200 / 2) / Math.tan(Math.PI / totalCards)) + 50; 
        const angleStep = 360 / totalCards;

        cards.forEach((card, index) => {
            const el = document.createElement('div');
            el.className = 'card';
            el.style.backgroundImage = `url('${card.image}')`;
            el.dataset.index = index;
            
            // Position in 3D circle
            const angle = index * angleStep;
            el.style.transform = `rotateY(${angle}deg) translateZ(${radius}px)`;
            
            carousel.appendChild(el);
        });

        state.radius = radius; // Store for updateCarousel
        updateCarousel();
    } catch (err) {
        console.error("Failed to load deck:", err);
    }
}

function updateCarousel() {
    const angleStep = 360 / state.deck.length;
    const currentAngle = -state.currentCardIndex * angleStep;
    // Use stored radius or default
    const r = state.radius || 400;
    carousel.style.transform = `translateZ(-${r}px) rotateY(${currentAngle}deg)`;
    
    // Highlight current card
    document.querySelectorAll('.card').forEach((el, i) => {
        if (i === state.currentCardIndex) {
            el.classList.add('selected');
        } else {
            el.classList.remove('selected');
        }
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
}

function selectCurrentCard() {
    const card = state.deck[state.currentCardIndex];
    if (state.selectedCards.some(c => c.id === card.id)) return; // Already selected
    
    state.selectedCards.push(card);
    document.getElementById('selected-count').innerText = state.selectedCards.length;
    
    // Visual feedback
    const cardEl = document.querySelector(`.card[data-index="${state.currentCardIndex}"]`);
    cardEl.style.boxShadow = "0 0 50px #ffd700";
    
    if (state.selectedCards.length >= 3) {
        state.gestureRecognizer = null; // Stop recognizing gestures
        state.webcamRunning = false;
        const track = video.srcObject.getTracks()[0];
        if (track) track.stop(); // Stop camera
        
        switchScreen('result');
        renderSpread();
        performReading(); 
    }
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
        
        const label = document.createElement('p');
        label.innerText = `${positions[index]}: ${card.name}`;
        
        wrapper.appendChild(img);
        wrapper.appendChild(label);
        spreadContainer.appendChild(wrapper);
    });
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
