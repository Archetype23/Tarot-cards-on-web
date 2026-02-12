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

    // Start detection loop
    video.addEventListener('loadeddata', predictWebcam);
}

// --- Navigation ---
function switchScreen(screenName) {
    // Hide all
    Object.values(screens).forEach(el => {
        el.classList.remove('active');
        setTimeout(() => el.classList.add('hidden'), 500); // Delay for transition
    });
    
    // Show target
    const target = screens[screenName];
    target.classList.remove('hidden');
    // Small delay to allow display:block to apply before opacity transition
    setTimeout(() => target.classList.add('active'), 50);
    
    state.screen = screenName;
}

// --- Event Listeners ---
document.getElementById('start-btn').addEventListener('click', () => {
    switchScreen('topic');
});

document.querySelectorAll('.topic-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        state.topic = e.target.dataset.topic;
        console.log("Topic selected:", state.topic);
        switchScreen('card');
        // Initialize carousel here (mock)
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
        const radius = 400; // Distance from center
        const totalCards = cards.length;
        const angleStep = 360 / totalCards;

        cards.forEach((card, index) => {
            const el = document.createElement('div');
            el.className = 'card';
            // Use back of card initially, flip when selected? 
            // For now, let's show the face so we can see them.
            el.style.backgroundImage = `url('${card.image}')`;
            el.dataset.index = index;
            el.dataset.name = card.name;
            
            // Position in 3D circle
            const angle = index * angleStep;
            el.style.transform = `rotateY(${angle}deg) translateZ(${radius}px)`;
            
            carousel.appendChild(el);
        });

        updateCarousel();
    } catch (err) {
        console.error("Failed to load deck:", err);
    }
}

function updateCarousel() {
    const angleStep = 360 / state.deck.length;
    const currentAngle = -state.currentCardIndex * angleStep;
    carousel.style.transform = `translateZ(-400px) rotateY(${currentAngle}deg)`;
    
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
        setTimeout(() => {
            switchScreen('result');
            performReading(); // Transition to next phase
        }, 1000);
    }
}

// --- Gesture Logic ---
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
