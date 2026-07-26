/* =========================================================================
   MAGIC AIR STUDIO PRO — APPLICATION LOGIC
   Sections:
     1. DOM references & global state
     2. Boot sequence
     3. Audio engine (Web Audio API — sound effects + generative ambient music)
     4. Background particle field (decorative canvas behind the UI)
     5. Camera + MediaPipe Hands setup / error handling
     6. Coordinate mapping helpers
     7. Hand-skeleton rendering
     8. Gesture recognition (finger-state → gesture classification)
     9. Drawing engine (smoothing, glow strokes, per-mode particle FX)
    10. Eraser
    11. Clear-canvas confirmation + confetti
    12. Save / Screenshot
    13. Toolbar wiring (colors, brush sizes, effect modes)
    14. Stats, clock, FPS
    15. Fullscreen / music / theme / sidebar toggles
    16. Keyboard shortcuts
    17. Main render loop
   ========================================================================= */

(() => {
  'use strict';

  /* ======================================================================
     1. DOM REFERENCES & GLOBAL STATE
     ====================================================================== */
  const $ = (sel) => document.querySelector(sel);

  const bootScreen      = $('#boot-screen');
  const appRoot         = $('#app');
  const videoEl         = $('#webcam');
  const drawCanvas      = $('#draw-canvas');
  const fxCanvas        = $('#fx-canvas');
  const landmarkCanvas  = $('#landmark-canvas');
  const stageEl         = $('#stage');
  const particlesBgCvs  = $('#particles-canvas');
  const confettiCvs     = $('#confetti-canvas');

  const drawCtx     = drawCanvas.getContext('2d');
  const fxCtx       = fxCanvas.getContext('2d');
  const landmarkCtx = landmarkCanvas.getContext('2d');
  const bgCtx       = particlesBgCvs.getContext('2d');
  const confettiCtx = confettiCvs.getContext('2d');

  const handStatusPill  = $('#hand-status-pill');
  const handStatusLabel = $('#hand-status-label');
  const handConfidence  = $('#hand-confidence');
  const gesturePill     = $('#gesture-pill');
  const gestureIcon     = $('#gesture-icon');
  const gestureLabel    = $('#gesture-label');
  const fpsCounterEl    = $('#fps-counter');
  const liveClockEl     = $('#live-clock');
  const pausedBanner    = $('#paused-banner');
  const cameraErrorBox  = $('#camera-error');
  const cameraErrorTitle= $('#camera-error-title');
  const cameraErrorDesc = $('#camera-error-desc');
  const brushIndicatorDot = $('#brush-indicator-dot');
  const confirmDialog   = $('#confirm-dialog');
  const saveToast       = $('#save-toast');

  // Global mutable application state
  const state = {
    booted:false,
    color:'#ff3b5c',
    brushSize:12,
    effectMode:'neon',
    rainbowActive:false,
    rainbowHue:0,

    handPresent:false,
    handSearchedOnce:false,
    landmarks:null,           // latest 21 landmarks (normalized 0..1)
    handedness:null,

    gesture:'none',           // current classified gesture
    lastGesture:'none',
    gestureHoldStart:0,        // timestamp the current gesture started
    oneShotFired:false,        // prevents repeat-fire of clear/screenshot while held

    isDrawing:false,
    isPaused:false,
    strokeHistory:[],          // last few smoothed points for curve interpolation

    // stats
    strokeCount:0,
    drawingMs:0,
    lastDrawTickTime:0,
    colorsUsed:new Set(),
    totalDistance:0,

    // fps
    fpsLastTime:performance.now(),
    fpsFrames:0,
    fps:60,

    videoW:1280,
    videoH:720,

    musicOn:false,
    lightTheme:false,
    sidebarOpen:true,
  };

  const clamp = (v,min,max) => Math.max(min, Math.min(max, v));
  const lerp  = (a,b,t) => a + (b - a) * t;
  const dist2 = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);

  /* ======================================================================
     2. BOOT SEQUENCE
     ====================================================================== */
  function runBootSequence(){
    const steps = document.querySelectorAll('.boot-step');
    const fill  = $('#boot-progress-fill');
    const totalMs = 3000;
    let elapsed = 0;

    // Step highlight timings roughly match the CSS text-reveal delays.
    const stepTimes = [100, 900, 1700, 2500];
    stepTimes.forEach((t, i) => {
      setTimeout(() => steps[i] && steps[i].classList.add('active'), t);
    });

    const tick = () => {
      elapsed += 16;
      fill.style.width = `${clamp((elapsed/totalMs)*100,0,100)}%`;
      if (elapsed < totalMs) requestAnimationFrame(tick);
    };
    tick();

    setTimeout(enterApp, totalMs + 250);
  }

  function enterApp(){
    bootScreen.classList.add('hidden');
    appRoot.classList.remove('hidden');
    appRoot.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => appRoot.classList.add('app-visible'));
    state.booted = true;

    initAudio();
    initBackgroundParticles();
    resizeAllCanvases();
    startCamera();
    startMainLoop();
    speakWelcome();
  }

  /* ======================================================================
     3. AUDIO ENGINE — Web Audio API (no external sound files needed)
     ====================================================================== */
  let audioCtx = null;
  let musicNodes = null;

  function initAudio(){
    try{
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }catch(e){
      console.warn('Web Audio unavailable', e);
    }
  }

  // Generic soft tone with an attack/decay envelope — used for all UI blips.
  function playTone({freq=440, duration=0.18, type='sine', gain=0.05, glideTo=null}={}){
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, audioCtx.currentTime + duration);
    amp.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    amp.gain.exponentialRampToValueAtTime(gain, audioCtx.currentTime + 0.02);
    amp.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
    osc.connect(amp).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration + 0.02);
  }

  const SFX = {
    drawStart : () => playTone({freq:520, duration:0.10, type:'sine',   gain:0.04, glideTo:680}),
    drawEnd   : () => playTone({freq:420, duration:0.14, type:'sine',   gain:0.035, glideTo:280}),
    colorChange: () => playTone({freq:660, duration:0.12, type:'triangle', gain:0.045}),
    menuOpen  : () => playTone({freq:340, duration:0.08, type:'sine',   gain:0.03}),
    save      : () => {
      [523,659,784,1046].forEach((f,i)=> setTimeout(()=>playTone({freq:f, duration:0.22, type:'sine', gain:0.05}), i*90));
    },
    clear     : () => playTone({freq:200, duration:0.3, type:'sawtooth', gain:0.03, glideTo:80}),
    error     : () => playTone({freq:180, duration:0.25, type:'square', gain:0.03}),
  };

  // Simple generative ambient pad + gentle pentatonic plucks for background music.
  function startMusic(){
    if (!audioCtx || musicNodes) return;
    const master = audioCtx.createGain();
    master.gain.value = 0.05;
    master.connect(audioCtx.destination);

    const pad = audioCtx.createGain();
    pad.gain.value = 0.6;
    pad.connect(master);

    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    osc1.type = 'sine'; osc1.frequency.value = 110;
    osc2.type = 'sine'; osc2.frequency.value = 165;
    const lfo = audioCtx.createOscillator();
    const lfoGain = audioCtx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 40;
    lfo.connect(lfoGain).connect(osc2.frequency);
    osc1.connect(pad); osc2.connect(pad);
    osc1.start(); osc2.start(); lfo.start();

    const scale = [261.6, 293.7, 329.6, 392.0, 440.0, 523.3]; // pentatonic-ish
    const pluckInterval = setInterval(() => {
      if (!state.musicOn) return;
      const f = scale[Math.floor(Math.random()*scale.length)];
      playTone({freq:f, duration:1.4, type:'sine', gain:0.02});
    }, 2600);

    musicNodes = { master, pad, osc1, osc2, lfo, pluckInterval };
  }
  function stopMusic(){
    if (!musicNodes) return;
    try{
      musicNodes.osc1.stop(); musicNodes.osc2.stop(); musicNodes.lfo.stop();
      clearInterval(musicNodes.pluckInterval);
      musicNodes.master.disconnect();
    }catch(e){/* already stopped */}
    musicNodes = null;
  }

  function speakWelcome(){
    if (!('speechSynthesis' in window)) return;
    try{
      const u = new SpeechSynthesisUtterance('Welcome to Magic Air Studio. Show me your hand to begin drawing.');
      u.rate = 1; u.pitch = 1.05; u.volume = 0.6;
      const voices = speechSynthesis.getVoices();
      if (voices.length) u.voice = voices.find(v => /female|en-/i.test(v.name)) || voices[0];
      speechSynthesis.speak(u);
    }catch(e){ /* ignore */ }
  }

  /* ======================================================================
     4. BACKGROUND PARTICLE FIELD (decorative)
     ====================================================================== */
  let bgParticles = [];
  function initBackgroundParticles(){
    resizeBgCanvas();
    bgParticles = Array.from({length:60}, () => ({
      x:Math.random()*particlesBgCvs.width,
      y:Math.random()*particlesBgCvs.height,
      r:Math.random()*2+0.5,
      vy:-(Math.random()*0.3+0.05),
      vx:(Math.random()-0.5)*0.15,
      alpha:Math.random()*0.5+0.1,
    }));
    window.addEventListener('resize', resizeBgCanvas);
  }
  function resizeBgCanvas(){
    particlesBgCvs.width = window.innerWidth;
    particlesBgCvs.height = window.innerHeight;
  }
  function drawBackgroundParticles(){
    bgCtx.clearRect(0,0,particlesBgCvs.width,particlesBgCvs.height);
    bgCtx.fillStyle = '#ffffff';
    for (const p of bgParticles){
      p.y += p.vy; p.x += p.vx;
      if (p.y < -10) p.y = particlesBgCvs.height + 10;
      if (p.x < -10) p.x = particlesBgCvs.width + 10;
      if (p.x > particlesBgCvs.width+10) p.x = -10;
      bgCtx.globalAlpha = p.alpha;
      bgCtx.beginPath();
      bgCtx.arc(p.x, p.y, p.r, 0, Math.PI*2);
      bgCtx.fill();
    }
    bgCtx.globalAlpha = 1;
  }

  /* ======================================================================
     5. CAMERA + MEDIAPIPE HANDS
     ====================================================================== */
  let mpHands = null;
  let mpCamera = null;

  function startCamera(){
    cameraErrorBox.classList.add('hidden');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
      showCameraError('Browser Not Supported', 'Your browser does not support webcam access. Please use an up-to-date Chrome, Edge, or Firefox.');
      return;
    }
    if (typeof Hands === 'undefined' || typeof Camera === 'undefined'){
      showCameraError('AI Engine Failed to Load', 'The hand-tracking library could not be loaded. Check your internet connection and try again.');
      return;
    }

    try{
      mpHands = new Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
      });
      mpHands.setOptions({
        maxNumHands:1,
        modelComplexity:1,
        minDetectionConfidence:0.7,
        minTrackingConfidence:0.6,
      });
      mpHands.onResults(onHandResults);

      mpCamera = new Camera(videoEl, {
        onFrame: async () => {
          try{ await mpHands.send({ image: videoEl }); }catch(e){ /* frame skip, ignore */ }
        },
        width:1280,
        height:720,
      });

      mpCamera.start().then(() => {
        setTimeout(() => {
          if (videoEl.videoWidth){
            state.videoW = videoEl.videoWidth;
            state.videoH = videoEl.videoHeight;
          }
          resizeAllCanvases();
        }, 400);
      }).catch(handleCameraError);

    }catch(err){
      handleCameraError(err);
    }
  }

  function handleCameraError(err){
    console.error('Camera error:', err);
    SFX.error();
    const name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError'){
      showCameraError('Camera Permission Denied', 'Please allow camera access in your browser settings, then try again.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError'){
      showCameraError('No Camera Found', 'We couldn\u2019t find a webcam on this device. Connect one and try again.');
    } else {
      showCameraError('Camera Unavailable', 'Something went wrong while starting your camera. Check permissions and try again.');
    }
  }

  function showCameraError(title, desc){
    cameraErrorTitle.textContent = title;
    cameraErrorDesc.textContent = desc;
    cameraErrorBox.classList.remove('hidden');
    setHandState('none');
  }

  $('#camera-retry-btn').addEventListener('click', () => {
    cameraErrorBox.classList.add('hidden');
    startCamera();
  });

  function resizeAllCanvases(){
    const rect = stageEl.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    [drawCanvas, fxCanvas, landmarkCanvas].forEach((cvs) => {
      const keepContent = cvs === drawCanvas && cvs.width > 0;
      let snapshot = null;
      if (keepContent){
        snapshot = document.createElement('canvas');
        snapshot.width = cvs.width; snapshot.height = cvs.height;
        snapshot.getContext('2d').drawImage(cvs, 0, 0);
      }
      cvs.width  = Math.max(1, Math.floor(rect.width * dpr));
      cvs.height = Math.max(1, Math.floor(rect.height * dpr));
      const ctx = cvs.getContext('2d');
      ctx.setTransform(dpr,0,0,dpr,0,0);
      if (snapshot){
        ctx.drawImage(snapshot, 0, 0, snapshot.width/dpr, snapshot.height/dpr);
      }
    });
  }
  window.addEventListener('resize', () => { if(state.booted) resizeAllCanvases(); });

  /* ======================================================================
     6. COORDINATE MAPPING — normalized landmark (0..1) → canvas pixels
        Video/canvases use CSS object-fit:cover, so we replicate the same
        "cover" cropping math when mapping points.
     ====================================================================== */
  function mapPoint(nx, ny){
    const rect = stageEl.getBoundingClientRect();
    const cw = rect.width, ch = rect.height;
    const vw = state.videoW, vh = state.videoH;
    const scale = Math.max(cw/vw, ch/vh);
    const drawnW = vw*scale, drawnH = vh*scale;
    const offX = (cw - drawnW)/2, offY = (ch - drawnH)/2;
    return { x: nx*vw*scale + offX, y: ny*vh*scale + offY };
  }

  /* ======================================================================
     7. HAND-SKELETON RENDERING
     ====================================================================== */
  const HAND_CONNECTIONS = [
    [0,1],[1,2],[2,3],[3,4],           // thumb
    [0,5],[5,6],[6,7],[7,8],           // index
    [5,9],[9,10],[10,11],[11,12],      // middle
    [9,13],[13,14],[14,15],[15,16],    // ring
    [13,17],[17,18],[18,19],[19,20],   // pinky
    [0,17],
  ];

  function drawSkeleton(landmarks, confidence){
    const rect = stageEl.getBoundingClientRect();
    landmarkCtx.clearRect(0,0,rect.width,rect.height);
    if (!landmarks) return;

    const pts = landmarks.map(lm => mapPoint(lm.x, lm.y));

    // connecting lines
    landmarkCtx.lineWidth = 2;
    landmarkCtx.strokeStyle = `rgba(0,245,255,${0.35 + confidence*0.4})`;
    landmarkCtx.shadowColor = 'rgba(0,245,255,0.8)';
    landmarkCtx.shadowBlur = 8;
    HAND_CONNECTIONS.forEach(([a,b]) => {
      landmarkCtx.beginPath();
      landmarkCtx.moveTo(pts[a].x, pts[a].y);
      landmarkCtx.lineTo(pts[b].x, pts[b].y);
      landmarkCtx.stroke();
    });

    // joints
    landmarkCtx.shadowBlur = 6;
    pts.forEach((p, i) => {
      const isTip = [4,8,12,16,20].includes(i);
      landmarkCtx.beginPath();
      landmarkCtx.arc(p.x, p.y, isTip ? 5 : 3, 0, Math.PI*2);
      landmarkCtx.fillStyle = isTip ? '#ff2ee6' : '#f2f4ff';
      landmarkCtx.fill();
    });
    landmarkCtx.shadowBlur = 0;
  }

  /* ======================================================================
     8. GESTURE RECOGNITION
     ====================================================================== */
  function fingerExtended(lm, tip, pip, wrist=0){
    const dTip = dist2(lm[wrist], lm[tip]);
    const dPip = dist2(lm[wrist], lm[pip]);
    return dTip > dPip * 1.15;
  }
  function thumbExtended(lm){
    const dTip = dist2(lm[4], lm[17]);
    const dIp  = dist2(lm[3], lm[17]);
    return dTip > dIp * 1.05;
  }

  function classifyGesture(lm){
    const indexUp  = fingerExtended(lm, 8, 6);
    const middleUp = fingerExtended(lm, 12, 10);
    const ringUp   = fingerExtended(lm, 16, 14);
    const pinkyUp  = fingerExtended(lm, 20, 18);
    const thumbUp  = thumbExtended(lm);

    const handSpan = dist2(lm[0], lm[9]) || 0.001; // rough hand-size normalizer
    const indexMiddleGap = dist2(lm[8], lm[12]) / handSpan;

    if (indexUp && middleUp && ringUp && pinkyUp) return 'resume';
    if (!indexUp && !middleUp && !ringUp && !pinkyUp && !thumbUp) return 'pause';
    if (thumbUp && !indexUp && !middleUp && !ringUp && !pinkyUp && lm[4].y < lm[0].y - 0.05) return 'clear';
    if (indexUp && middleUp && !ringUp && !pinkyUp){
      return indexMiddleGap > 0.9 ? 'screenshot' : 'erase';
    }
    if (indexUp && !middleUp && !ringUp && !pinkyUp) return 'draw';
    return 'none';
  }

  const GESTURE_META = {
    draw:      { icon:'☝️', label:'Drawing' },
    erase:     { icon:'✌️', label:'Erasing' },
    pause:     { icon:'✊', label:'Paused' },
    resume:    { icon:'✋', label:'Resumed' },
    clear:     { icon:'👍', label:'Clear Canvas' },
    screenshot:{ icon:'🤟', label:'Screenshot!' },
    none:      { icon:'🖐️', label:'No Gesture' },
  };

  function updateGestureUI(g){
    const meta = GESTURE_META[g] || GESTURE_META.none;
    gestureIcon.textContent = meta.icon;
    gestureLabel.textContent = meta.label;
    gesturePill.style.boxShadow = g === 'none' ? '' : '0 0 14px rgba(0,245,255,.35)';
  }

  function setHandState(s){
    handStatusPill.dataset.state = s;
    stageEl.dataset.hand = s;
    handStatusLabel.textContent = s === 'detected' ? 'Hand Detected' : s === 'none' ? 'No Hand' : 'Searching…';
  }

  /* ======================================================================
     MediaPipe results callback — runs each processed frame
     ====================================================================== */
  function onHandResults(results){
    state.handSearchedOnce = true;

    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0){
      state.handPresent = true;
      state.landmarks = results.multiHandLandmarks[0];
      const confidence = (results.multiHandedness && results.multiHandedness[0] && results.multiHandedness[0].score) || 0.8;
      state.confidence = confidence;
      setHandState('detected');
      handConfidence.textContent = `${Math.round(confidence*100)}%`;

      const gesture = classifyGesture(state.landmarks);
      handleGestureTransition(gesture);
    } else {
      state.handPresent = false;
      state.landmarks = null;
      handConfidence.textContent = '';
      setHandState(state.handSearchedOnce ? 'none' : 'searching');
      handleGestureTransition('none');
      state.strokeHistory = [];
      if (state.isDrawing) endStroke();
    }
  }

  function handleGestureTransition(gesture){
    if (gesture !== state.gesture){
      state.gesture = gesture;
      state.gestureHoldStart = performance.now();
      state.oneShotFired = false;
      updateGestureUI(gesture);

      if (gesture === 'pause'){ state.isPaused = true; pausedBanner.classList.remove('hidden'); if(state.isDrawing) endStroke(); }
      if (gesture === 'resume'){ state.isPaused = false; pausedBanner.classList.add('hidden'); }
      if (gesture !== 'draw' && state.isDrawing) endStroke();
      if (gesture !== 'erase') { /* nothing persistent to reset */ }
    }

    const heldMs = performance.now() - state.gestureHoldStart;

    // One-shot gestures require a short hold to avoid accidental triggers.
    if (!state.oneShotFired && heldMs > 650){
      if (gesture === 'clear'){ openConfirmDialog(); state.oneShotFired = true; }
      if (gesture === 'screenshot'){ takeScreenshot(); state.oneShotFired = true; }
    }
  }

  /* ======================================================================
     9. DRAWING ENGINE
     ====================================================================== */
  function currentDrawColor(){
    if (state.color === 'rainbow' || state.effectMode === 'rainbow'){
      state.rainbowHue = (state.rainbowHue + 2.2) % 360;
      return `hsl(${state.rainbowHue}, 95%, 62%)`;
    }
    return state.color;
  }

  function beginStroke(){
    state.isDrawing = true;
    state.strokeCount++;
    $('#stat-strokes').textContent = state.strokeCount;
    state.colorsUsed.add(state.color === 'rainbow' ? 'rainbow' : state.color);
    $('#stat-colors').textContent = state.colorsUsed.size;
    SFX.drawStart();
  }
  function endStroke(){
    if (!state.isDrawing) return;
    state.isDrawing = false;
    state.strokeHistory = [];
    SFX.drawEnd();
  }

  // Smooth freehand stroke using quadratic curves through midpoints — avoids
  // jagged polylines while still tracking the fingertip responsively.
  function strokeTo(pt, color, size){
    const hist = state.strokeHistory;
    hist.push(pt);
    if (hist.length > 3) hist.shift();
    if (hist.length < 2) return;

    const [p1, p2] = hist.length === 3 ? [hist[0], hist[1]] : [hist[0], hist[1]];
    const p3 = hist[hist.length-1];
    const mid1 = { x:(p1.x+p2.x)/2, y:(p1.y+p2.y)/2 };
    const mid2 = { x:(p2.x+p3.x)/2, y:(p2.y+p3.y)/2 };

    // Outer glow pass
    drawCtx.save();
    drawCtx.lineJoin = 'round'; drawCtx.lineCap = 'round';
    drawCtx.shadowColor = color; drawCtx.shadowBlur = size * 1.8;
    drawCtx.strokeStyle = color; drawCtx.globalAlpha = 0.35;
    drawCtx.lineWidth = size * 2.1;
    drawCtx.beginPath(); drawCtx.moveTo(mid1.x, mid1.y); drawCtx.quadraticCurveTo(p2.x, p2.y, mid2.x, mid2.y); drawCtx.stroke();
    drawCtx.restore();

    // Inner bright core pass
    drawCtx.save();
    drawCtx.lineJoin = 'round'; drawCtx.lineCap = 'round';
    drawCtx.shadowColor = '#ffffff'; drawCtx.shadowBlur = size * 0.6;
    drawCtx.strokeStyle = color; drawCtx.globalAlpha = 0.95;
    drawCtx.lineWidth = Math.max(1.5, size * 0.55);
    drawCtx.beginPath(); drawCtx.moveTo(mid1.x, mid1.y); drawCtx.quadraticCurveTo(p2.x, p2.y, mid2.x, mid2.y); drawCtx.stroke();
    drawCtx.restore();

    // distance stat
    state.totalDistance += dist2(mid1, mid2);
    $('#stat-distance').textContent = Math.round(state.totalDistance);

    spawnModeParticles(p3, color, size);
  }

  function eraseAt(pt, size){
    drawCtx.save();
    drawCtx.globalCompositeOperation = 'destination-out';
    const r = size * 2.4;
    const grad = drawCtx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    drawCtx.fillStyle = grad;
    drawCtx.beginPath(); drawCtx.arc(pt.x, pt.y, r, 0, Math.PI*2); drawCtx.fill();
    drawCtx.restore();
  }

  /* ---------------- per-mode particle FX (rendered on fx-canvas) --------- */
  let fxParticles = [];
  function spawnModeParticles(pt, color, size){
    const mode = state.effectMode;
    const n = mode === 'galaxy' || mode === 'magicdust' ? 3 : 2;
    for (let i=0;i<n;i++){
      switch(mode){
        case 'fire':
          fxParticles.push({ x:pt.x+jitter(4), y:pt.y+jitter(4), vx:jitter(0.6), vy:-Math.random()*1.6-0.4,
            life:1, decay:0.03+Math.random()*0.02, size:size*0.4*Math.random()+2, color:`hsl(${20+Math.random()*25},100%,55%)`, shape:'circle' });
          break;
        case 'ice':
          fxParticles.push({ x:pt.x+jitter(6), y:pt.y+jitter(6), vx:jitter(0.3), vy:Math.random()*0.6+0.1,
            life:1, decay:0.02, size:size*0.35+2, color:'#bfefff', shape:'diamond', rot:Math.random()*Math.PI });
          break;
        case 'electric':
          if (Math.random() < 0.5){
            fxParticles.push({ x:pt.x, y:pt.y, vx:jitter(3), vy:jitter(3),
              life:1, decay:0.09, size:size*0.6+1, color:'#f5ffb0', shape:'bolt' });
          }
          break;
        case 'smoke':
          fxParticles.push({ x:pt.x+jitter(3), y:pt.y+jitter(3), vx:jitter(0.15), vy:-Math.random()*0.4-0.1,
            life:0.6, decay:0.012, size:size*0.9+4, color:'rgba(180,190,220,0.5)', shape:'blob', grow:1.02 });
          break;
        case 'galaxy':
          fxParticles.push({ x:pt.x+jitter(14), y:pt.y+jitter(14), vx:jitter(0.1), vy:jitter(0.1),
            life:1, decay:0.015, size:Math.random()*1.6+0.6, color:'#dff0ff', shape:'star', twinkle:Math.random()*Math.PI*2 });
          break;
        case 'magicdust':
          fxParticles.push({ x:pt.x+jitter(8), y:pt.y+jitter(8), vx:jitter(0.3), vy:Math.random()*0.5+0.1,
            life:1, decay:0.02, size:Math.random()*2+1, color:'#ffd36a', shape:'star', twinkle:Math.random()*Math.PI*2 });
          break;
        default: // neon — soft sparkle trail
          fxParticles.push({ x:pt.x+jitter(5), y:pt.y+jitter(5), vx:jitter(0.4), vy:jitter(0.4)-0.2,
            life:1, decay:0.035, size:Math.random()*2+1, color, shape:'circle' });
      }
    }
    if (fxParticles.length > 600) fxParticles.splice(0, fxParticles.length-600);
  }
  function jitter(range){ return (Math.random()-0.5)*range; }

  function updateAndDrawFx(){
    const rect = stageEl.getBoundingClientRect();
    fxCtx.clearRect(0,0,rect.width,rect.height);
    fxParticles = fxParticles.filter(p => p.life > 0);
    for (const p of fxParticles){
      p.x += p.vx; p.y += p.vy; p.life -= p.decay;
      if (p.grow) p.size *= p.grow;
      fxCtx.save();
      fxCtx.globalAlpha = clamp(p.life,0,1);
      fxCtx.fillStyle = p.color; fxCtx.strokeStyle = p.color;
      fxCtx.shadowColor = p.color; fxCtx.shadowBlur = 6;
      if (p.shape === 'circle'){
        fxCtx.beginPath(); fxCtx.arc(p.x,p.y,p.size,0,Math.PI*2); fxCtx.fill();
      } else if (p.shape === 'diamond'){
        fxCtx.translate(p.x,p.y); fxCtx.rotate(p.rot||0);
        fxCtx.beginPath();
        fxCtx.moveTo(0,-p.size); fxCtx.lineTo(p.size,0); fxCtx.lineTo(0,p.size); fxCtx.lineTo(-p.size,0); fxCtx.closePath();
        fxCtx.fill();
      } else if (p.shape === 'bolt'){
        fxCtx.lineWidth = 1.4;
        fxCtx.beginPath(); fxCtx.moveTo(p.x,p.y);
        fxCtx.lineTo(p.x+jitter(6), p.y+jitter(6));
        fxCtx.lineTo(p.x+jitter(10), p.y+jitter(10));
        fxCtx.stroke();
      } else if (p.shape === 'blob'){
        fxCtx.beginPath(); fxCtx.arc(p.x,p.y,p.size,0,Math.PI*2); fxCtx.fill();
      } else if (p.shape === 'star'){
        const s = p.size * (1 + 0.4*Math.sin((p.twinkle||0) + performance.now()*0.006));
        fxCtx.beginPath(); fxCtx.arc(p.x,p.y,Math.max(0.3,s),0,Math.PI*2); fxCtx.fill();
      }
      fxCtx.restore();
    }
  }

  /* ======================================================================
     11. CLEAR CANVAS — confirmation dialog + confetti burst
     ====================================================================== */
  function openConfirmDialog(){
    confirmDialog.classList.remove('hidden');
    SFX.menuOpen();
  }
  function closeConfirmDialog(){ confirmDialog.classList.add('hidden'); }
  $('#confirm-yes').addEventListener('click', () => {
    const rect = stageEl.getBoundingClientRect();
    drawCtx.clearRect(0,0,rect.width,rect.height);
    fxParticles = [];
    closeConfirmDialog();
    burstConfetti();
    SFX.clear();
  });
  $('#confirm-no').addEventListener('click', closeConfirmDialog);
  $('#clear-btn').addEventListener('click', openConfirmDialog);

  let confettiParticles = [];
  function burstConfetti(){
    confettiCvs.width = window.innerWidth; confettiCvs.height = window.innerHeight;
    const colors = ['#00f5ff','#ff2ee6','#7b2ff7','#ffd12f','#2fe88f'];
    const cx = window.innerWidth/2, cy = window.innerHeight/2;
    for (let i=0;i<120;i++){
      confettiParticles.push({
        x:cx, y:cy,
        vx:(Math.random()-0.5)*10, vy:(Math.random()-0.9)*10,
        rot:Math.random()*Math.PI*2, vr:(Math.random()-0.5)*0.3,
        size:Math.random()*6+4, color:colors[Math.floor(Math.random()*colors.length)],
        life:1, decay:0.012,
      });
    }
  }
  function updateAndDrawConfetti(){
    if (!confettiParticles.length){ confettiCtx.clearRect(0,0,confettiCvs.width,confettiCvs.height); return; }
    confettiCtx.clearRect(0,0,confettiCvs.width,confettiCvs.height);
    confettiParticles = confettiParticles.filter(p => p.life > 0);
    for (const p of confettiParticles){
      p.x += p.vx; p.y += p.vy; p.vy += 0.18; p.rot += p.vr; p.life -= p.decay;
      confettiCtx.save();
      confettiCtx.globalAlpha = clamp(p.life,0,1);
      confettiCtx.translate(p.x,p.y); confettiCtx.rotate(p.rot);
      confettiCtx.fillStyle = p.color;
      confettiCtx.fillRect(-p.size/2,-p.size/2,p.size,p.size*0.6);
      confettiCtx.restore();
    }
  }

  /* ======================================================================
     12. SAVE / SCREENSHOT
     ====================================================================== */
  function downloadCanvasAsPNG(canvas, filename){
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 'image/png', 1.0);
  }

  function composeStageSnapshot(){
    // Combine mirrored video + drawing + fx into one high-res canvas.
    const rect = stageEl.getBoundingClientRect();
    const out = document.createElement('canvas');
    out.width = rect.width * 2; out.height = rect.height * 2; // upscale for "high resolution"
    const octx = out.getContext('2d');
    octx.save();
    octx.scale(2,2);
    octx.translate(rect.width,0); octx.scale(-1,1); // mirror to match on-screen view
    octx.fillStyle = '#05060f';
    octx.fillRect(-rect.width,0,rect.width,rect.height);
    try{ octx.drawImage(videoEl, 0,0, rect.width, rect.height); }catch(e){/* video may not be ready */}
    octx.drawImage(drawCanvas, 0,0, rect.width, rect.height);
    octx.drawImage(fxCanvas, 0,0, rect.width, rect.height);
    octx.restore();
    return out;
  }

  $('#save-btn').addEventListener('click', () => {
    const snap = composeStageSnapshot();
    downloadCanvasAsPNG(snap, `magic-air-studio-${Date.now()}.png`);
    showSaveToast();
    SFX.save();
  });
  function takeScreenshot(){
    const snap = composeStageSnapshot();
    downloadCanvasAsPNG(snap, `magic-air-screenshot-${Date.now()}.png`);
    showSaveToast('📸 Screenshot captured!');
    SFX.save();
    burstConfetti();
  }
  $('#screenshot-btn').addEventListener('click', takeScreenshot);
  function showSaveToast(msg){
    saveToast.textContent = msg || '✅ Artwork saved!';
    saveToast.classList.remove('show'); saveToast.classList.add('hidden');
    requestAnimationFrame(() => { saveToast.classList.remove('hidden'); saveToast.classList.add('show'); });
  }

  /* ======================================================================
     13. TOOLBAR WIRING
     ====================================================================== */
  document.querySelectorAll('.color-swatch').forEach((btn, i) => {
    if (i === 0) btn.classList.add('active');
    btn.addEventListener('click', () => {
      document.querySelectorAll('.color-swatch').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.color = btn.dataset.color;
      updateBrushIndicator();
      SFX.colorChange();
    });
  });

  document.querySelectorAll('.brush-btn').forEach((btn) => {
    if (Number(btn.dataset.size) === state.brushSize) btn.classList.add('active');
    btn.addEventListener('click', () => {
      document.querySelectorAll('.brush-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.brushSize = Number(btn.dataset.size);
      updateBrushIndicator();
    });
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.effectMode = btn.dataset.mode;
      SFX.colorChange();
    });
  });

  function updateBrushIndicator(){
    const size = clamp(state.brushSize, 4, 40);
    brushIndicatorDot.style.width = `${size}px`;
    brushIndicatorDot.style.height = `${size}px`;
    brushIndicatorDot.style.background = state.color === 'rainbow' ? 'linear-gradient(135deg,#ff3b5c,#2f8bff,#2fe88f,#ffd12f)' : state.color;
    brushIndicatorDot.style.boxShadow = `0 0 12px ${state.color === 'rainbow' ? '#ff2ee6' : state.color}`;
  }
  updateBrushIndicator();

  /* ======================================================================
     14. STATS, CLOCK, FPS
     ====================================================================== */
  function updateClock(){
    const now = new Date();
    liveClockEl.textContent = now.toLocaleTimeString([], { hour12:false });
  }
  setInterval(updateClock, 1000);
  updateClock();

  function updateFps(now){
    state.fpsFrames++;
    if (now - state.fpsLastTime >= 500){
      state.fps = Math.round((state.fpsFrames * 1000) / (now - state.fpsLastTime));
      fpsCounterEl.textContent = `${state.fps} FPS`;
      state.fpsFrames = 0;
      state.fpsLastTime = now;
    }
  }

  function updateDrawingTimeStat(now){
    if (state.isDrawing){
      if (state.lastDrawTickTime){
        state.drawingMs += now - state.lastDrawTickTime;
      }
      state.lastDrawTickTime = now;
      const totalSec = Math.floor(state.drawingMs/1000);
      const mm = String(Math.floor(totalSec/60)).padStart(2,'0');
      const ss = String(totalSec%60).padStart(2,'0');
      $('#stat-time').textContent = `${mm}:${ss}`;
    } else {
      state.lastDrawTickTime = 0;
    }
  }

  /* ======================================================================
     15. FULLSCREEN / MUSIC / THEME / SIDEBAR TOGGLES
     ====================================================================== */
  $('#fullscreen-toggle').addEventListener('click', () => {
    if (!document.fullscreenElement){ document.documentElement.requestFullscreen().catch(()=>{}); }
    else { document.exitFullscreen(); }
  });

  $('#music-toggle').addEventListener('click', toggleMusic);
  function toggleMusic(){
    state.musicOn = !state.musicOn;
    $('#music-toggle').style.opacity = state.musicOn ? '1' : '.55';
    if (state.musicOn) startMusic(); else stopMusic();
  }

  $('#theme-toggle').addEventListener('click', () => {
    state.lightTheme = !state.lightTheme;
    document.body.classList.toggle('theme-light', state.lightTheme);
  });

  $('#sidebar-toggle').addEventListener('click', toggleSidebar);
  $('#sidebar-close').addEventListener('click', toggleSidebar);
  function toggleSidebar(){
    state.sidebarOpen = !state.sidebarOpen;
    const sb = $('#right-sidebar');
    sb.classList.toggle('collapsed', !state.sidebarOpen && window.innerWidth > 1080);
    sb.classList.toggle('open', state.sidebarOpen && window.innerWidth <= 1080);
  }

  /* ======================================================================
     16. KEYBOARD SHORTCUTS
     ====================================================================== */
  window.addEventListener('keydown', (e) => {
    if (!state.booted) return;
    const key = e.key.toLowerCase();
    if (key === 's'){ $('#save-btn').click(); }
    else if (key === 'v'){ takeScreenshot(); }
    else if (key === 'c'){ openConfirmDialog(); }
    else if (key === 'm'){ toggleMusic(); }
    else if (key === 'f'){ $('#fullscreen-toggle').click(); }
    else if (['1','2','3','4'].includes(key)){
      const btns = document.querySelectorAll('.brush-btn');
      const idx = Number(key) - 1;
      if (btns[idx]) btns[idx].click();
    }
  });

  /* ======================================================================
     17. MAIN RENDER LOOP (~60 FPS) — smooths the fingertip point, draws
         strokes/erases, redraws skeleton + fx + background + confetti.
     ====================================================================== */
  let smoothedPoint = null;

  function mainLoopStep(now){
    updateFps(now);
    drawBackgroundParticles();
    updateAndDrawFx();
    updateAndDrawConfetti();
    updateDrawingTimeStat(now);

    if (state.landmarks && !state.isPaused){
      drawSkeleton(state.landmarks, state.confidence || 0.8);

      const fingertip = mapPoint(state.landmarks[8].x, state.landmarks[8].y);
      smoothedPoint = smoothedPoint
        ? { x: lerp(smoothedPoint.x, fingertip.x, 0.45), y: lerp(smoothedPoint.y, fingertip.y, 0.45) }
        : fingertip;

      if (state.gesture === 'draw'){
        if (!state.isDrawing) beginStroke();
        strokeTo(smoothedPoint, currentDrawColor(), state.brushSize);
      } else if (state.gesture === 'erase'){
        if (state.isDrawing) endStroke();
        eraseAt(smoothedPoint, state.brushSize);
      } else if (state.isDrawing){
        endStroke();
      }
    } else {
      landmarkCtx.clearRect(0,0,landmarkCanvas.width,landmarkCanvas.height);
      smoothedPoint = null;
    }

    requestAnimationFrame(mainLoopStep);
  }
  function startMainLoop(){ requestAnimationFrame(mainLoopStep); }

  /* ======================================================================
     BOOTSTRAP
     ====================================================================== */
  document.addEventListener('DOMContentLoaded', () => {
    // Boot sequence starts immediately; app becomes interactive after ~3s.
    runBootSequence();
  });

})();
