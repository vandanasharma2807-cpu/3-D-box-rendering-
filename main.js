// ===========================
// Import dependencies
// ===========================
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// ===========================
// Core Variables
// ===========================
let scene, camera, renderer, controls;
let boxMesh; // The currently visible box
let nextBoxMesh; // The box being faded in during transition

let autoPlay = true;
let rotationMode = "continuous"; // continuous | faces
let idleTimer = null;
let currentBoxIndex = 0;
let boxStartTime; // When the current box's cycle (hold+transition) started
let currentBoxDurationMs; // Total duration for the current box's cycle

// State tracking
let isTransitioning = false; // True during the 1s fade/spin animation
let continuousIntervalId = null; // Timer for the continuous mode 'hold' phase

// --- Face Sequence Mode Variables ---
let faceSequenceRunning = false;
let facesIntervalId = null;
let facesIndex = 0;

// Constants
let dynamicCameraDistance = 500;
const AUTOROTATE_IDLE_DELAY = 8000;

// --- NEW: Continuous Mode Constants (from video) ---
const CONTINUOUS_HOLD_DURATION_MS = 3500; // 3.5 second hold
const CONTINUOUS_TRANSITION_DURATION_MS = 500; // 0.5 second spin/fade
const TOTAL_CONTINUOUS_DURATION_MS = CONTINUOUS_HOLD_DURATION_MS + CONTINUOUS_TRANSITION_DURATION_MS;

// --- Face Sequence Mode Constants ---
const FACE_SEQUENCE_DURATION = 12 * 1000;
const FACE_DURATION = 2 * 1000;
const FACE_ORDER = ["front", "right", "back", "top", "left", "bottom"];

let boxDimensions = {};

// ===========================
// JSON Data Loading
// ===========================
async function loadBoxDimensions() {
  try {
    const response = await fetch("./displayBoundary.json");
    boxDimensions = await response.json();
    console.log("✅ Loaded box dimensions:", boxDimensions);
  } catch (err) {
    console.error("❌ Failed to load displayBoundary.json", err);
  }
}

// ===========================
// Box Textures List
// ===========================
const TEXTURE_BASES = [
  "box01", "box02", "box03", "box04", "box05", "box06", "box07", "box08", "box09", "box10",
  "box11", "box12", "box13", "box14", "box15", "box16", "box17", "box18", "box19", "box20",
  "box21", "box22", "box23", "box24", "box25", "box26", "box27", "box28", "box29", "box30",
  "box31", "box32", "box33", "box34", "box35", "box36", "box37", "box38", "box39", "box40",
];

// ===========================
// Easing Function
// ===========================
/**
 * A simple quadratic easing function.
 * @param {number} t - Progress, from 0 to 1.
 * @returns {number} Eased progress.
 */
function easeInOutQuad(t) {
  return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

// ===========================
// Initialize Scene
// ===========================
async function init() {
  const loadingIndicator = document.getElementById("loadingIndicator");
  if (loadingIndicator) {
    loadingIndicator.style.display = "block";
  }
  
  // Scene setup
  scene = new THREE.Scene();
  // scene.background = new THREE.Color(0x9e9e9e); // Old background color

  // --- NEW: Background Image ---
  // Assumes '54179.png' is in the same folder as index.html
  const loader = new THREE.TextureLoader();
  scene.background = loader.load('./54179.png'); 
  // --- END NEW: Background Image ---
  
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  scene.add(ambientLight);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1);
  dirLight.position.set(300, 300, 500);
  scene.add(dirLight);

  // --- THIS IS THE FIX ---
  // Increased the 'far' clipping plane from 5000 to 20000
  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 20000);
  // --- END OF FIX ---
  
  camera.position.set(0, 0, 500); // Initial position

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;

  // Event Listeners
  window.addEventListener("resize", onWindowResize);
  controls.addEventListener("start", handleUserInteractionStart);
  controls.addEventListener("end", handleUserInteractionEnd);
  
  document.getElementById("sidebarToggle").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  populateSidebar();
  
  // Load initial box
  await loadBoxDimensions();
  await applySetByIndex(0, true); // Pass 'true' for isFirstLoad
  
  // Hide loading indicator
  if (loadingIndicator) {
    loadingIndicator.style.display = "none";
  }

  updatePlayPauseUI();
  startIdleTimer();
  animate();
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// ===========================
// NEW: Box Creation Helper
// ===========================
/**
 * Creates a new box mesh with loaded textures.
 * @param {string} base - The base name of the texture (e.g., "box01").
 * @param {boolean} makeTransparent - If true, materials will be transparent and invisible.
 * @returns {Promise<THREE.Mesh | null>} The new mesh, or null if dims are missing.
 */
async function createBoxMesh(base, makeTransparent = false) {
  const loader = new THREE.TextureLoader();

  const [top, bottom, left, right, front, back] = await Promise.all([
    loader.loadAsync(`./assets/${base}_top.png`),
    loader.loadAsync(`./assets/${base}_bottom.png`),
    loader.loadAsync(`./assets/${base}_left.png`),
    loader.loadAsync(`./assets/${base}_right.png`),
    loader.loadAsync(`./assets/${base}_front.png`),
    loader.loadAsync(`./assets/${base}_back.png`),
  ]);

  const dims = boxDimensions[base];
  const boundary = boxDimensions["displayBoundary"];
  if (!dims || !boundary) {
    console.warn(`⚠️ Missing dimensions or display boundary for ${base}`);
    return null;
  }

  // Calculate scaled dimensions
  const length_mm = dims.length_mm;
  const breadth_mm = dims.breadth_mm;
  const height_mm = dims.height_mm;
  const boundaryWidth = boundary.width_px;
  const boundaryHeight = boundary.height_px;
  const lengthRatio = length_mm / boundaryWidth;
  const breadthRatio = breadth_mm / boundaryWidth;
  const heightRatio = height_mm / boundaryHeight;
  const maxRatio = Math.max(lengthRatio, breadthRatio, heightRatio);
  const scaleFactor = 1 / maxRatio;
  const scaledLength = length_mm * scaleFactor;
  const scaledBreadth = breadth_mm * scaleFactor;
  const scaledHeight = height_mm * scaleFactor;
  
  const geometry = new THREE.BoxGeometry(scaledLength, scaledHeight, scaledBreadth);
  
  const materials = [
    new THREE.MeshBasicMaterial({ map: right }),
    new THREE.MeshBasicMaterial({ map: left }),
    new THREE.MeshBasicMaterial({ map: top }),
    new THREE.MeshBasicMaterial({ map: bottom }),
    new THREE.MeshBasicMaterial({ map: front }),
    new THREE.MeshBasicMaterial({ map: back }),
  ];

  if (makeTransparent) {
    materials.forEach(m => {
      m.transparent = true;
      m.opacity = 0;
    });
  }
  
  const mesh = new THREE.Mesh(geometry, materials);
  return mesh;
}

// ===========================
// REFACTORED: Apply Set By Index
// ===========================
/**
 * Loads and displays a box by its index. This function is for
 * manual clicks or the very first load. It resets all animations.
 * @param {number} index - The index of the box to load.
 * @param {boolean} [isFirstLoad=false] - Special flag for init().
 */
async function applySetByIndex(index, isFirstLoad = false) {
  // Stop all running animations and timers
  stopContinuousSequence();
  stopFacesSequence();
  isTransitioning = false; // Force transition to stop
  
  currentBoxIndex = index;
  
  // Update UI
  updateActiveSidebarItem(index);
  updateInfoOverlay(index);
  preloadNextBoxTextures(); // Preload the *next* box

  // Create the new box (fully opaque)
  const newMesh = await createBoxMesh(TEXTURE_BASES[index], false);
  if (!newMesh) return; // Failed to create mesh

  // Remove old meshes
  if (boxMesh) scene.remove(boxMesh);
  if (nextBoxMesh) scene.remove(nextBoxMesh);
  
  // Assign new mesh
  boxMesh = newMesh;
  nextBoxMesh = null;
  scene.add(boxMesh);
  
  // Set camera
  fitCameraToBox();
  
  // --- UPDATED LOGIC ---
  // Set initial position based on the current mode
  const initialFace = (rotationMode === "continuous") ? 'front' : 'default';
  const pos = cameraPosForFace(initialFace);
  // --- END UPDATED LOGIC ---

  // Don't animate camera on first load, just set it
  if (isFirstLoad) {
    camera.position.set(pos.x, pos.y, pos.z);
    camera.lookAt(0, 0, 0);
  } else {
    await moveCameraTo(pos.x, pos.y, pos.z, 600);
  }
  
  // Reset timers and progress bar
  boxStartTime = performance.now();
  
  if (rotationMode === "continuous") {
    currentBoxDurationMs = TOTAL_CONTINUOUS_DURATION_MS;
    if (autoPlay) {
      startContinuousSequence(); // Start the new 3s hold timer
    }
  } else {
    currentBoxDurationMs = FACE_SEQUENCE_DURATION;
    if (autoPlay) {
      startFacesSequence();
    }
  }
  
  updateProgressBar(0);
}


// ===========================
// Camera Fitting (REWRITTEN FOR BUG FIX)
// ===========================
function fitCameraToBox() {
  if (!boxMesh) return;
  
  const boundingBox = new THREE.Box3().setFromObject(boxMesh);
  const boxSize = boundingBox.getSize(new THREE.Vector3()); // (x = length, y = height, z = breadth)

  const fov = camera.fov * (Math.PI / 180);
  const fovTan = Math.tan(fov / 2);

  // 1. Calculate distance needed for Front/Back view (fits X, Y, and clips Z)
  const distForHeight = boxSize.y / 2 / fovTan;
  const distForWidth = boxSize.x / 2 / (camera.aspect * fovTan);
  // --- THIS IS THE FIX ---
  // We also need to be far enough away to not clip the front face
  const clipDistFront = (boxSize.z / 2) + camera.near;
  const distFrontView = Math.max(distForHeight, distForWidth, clipDistFront);

  // 2. Calculate distance needed for Left/Right view (fits Z, Y, and clips X)
  const distForDepthAsWidth = boxSize.z / 2 / (camera.aspect * fovTan);
  // --- THIS IS THE FIX ---
  const clipDistSide = (boxSize.x / 2) + camera.near;
  const distSideView = Math.max(distForHeight, distForDepthAsWidth, clipDistSide);

  // 3. Calculate distance needed for Top/Bottom view (fits X, Z, and clips Y)
  const distForDepthAsHeight = boxSize.z / 2 / fovTan;
  // --- THIS IS THE FIX ---
  const clipDistTop = (boxSize.y / 2) + camera.near;
  const distTopView = Math.max(distForDepthAsHeight, distForWidth, clipDistTop);

  // The required distance is the maximum of all three view calculations
  const requiredDistance = Math.max(distFrontView, distSideView, distTopView);
  
  // Apply padding
  dynamicCameraDistance = requiredDistance * 1.7; 
  
  const center = boundingBox.getCenter(new THREE.Vector3());
  controls.target.copy(center);
  camera.lookAt(center);
  controls.update();
}

// ===========================
// Animate Loop
// ===========================
function animate() {
  requestAnimationFrame(animate);
  controls.update();

  // The main animate loop NO LONGER handles continuous rotation.
  // It just updates the progress bar.
  // The runContinuousTransition() function handles its own animation logic.

  if (autoPlay && !isTransitioning) {
    const elapsed = performance.now() - boxStartTime;
    const frac = Math.min(1, elapsed / currentBoxDurationMs);
    updateProgressBar(frac);
  } else if (!autoPlay) {
    // If paused, keep progress bar where it was
    const elapsed = performance.now() - boxStartTime;
    const frac = Math.min(1, elapsed / currentBoxDurationMs);
    updateProgressBar(frac);
  } else if (isTransitioning) {
    // During transition, the bar should be full
    updateProgressBar(1);
  }

  renderer.render(scene, camera);
}

// ===========================
// User Interaction & Timers
// ===========================
function startIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (autoPlay) return; // Already playing
    autoPlay = true; 
    if (rotationMode === 'continuous') {
      startContinuousSequence();
    } else {
      startFacesSequence();
    }
    updatePlayPauseUI();
  }, AUTOROTATE_IDLE_DELAY);
}
function handleUserInteractionStart() {
  autoPlay = false; // Pause on interaction
  stopContinuousSequence();
  stopFacesSequence();
  clearTimeout(idleTimer);
  updatePlayPauseUI();
}
function handleUserInteractionEnd() {
  startIdleTimer();
}

// ===========================
// Camera Move
// ===========================
function moveCameraTo(x, y, z, duration = 600) {
  return new Promise((resolve) => {
    const start = camera.position.clone();
    const end = new THREE.Vector3(x, y, z);
    const startTime = performance.now();
    
    function step() {
      // If user starts interacting, stop this animation
      if (autoPlay === false && !isTransitioning) {
        resolve();
        return;
      }

      const t = Math.min(1, (performance.now() - startTime) / duration);
      const easedT = easeInOutQuad(t); 
      camera.position.lerpVectors(start, end, easedT);
      camera.lookAt(0, 0, 0);
      
      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    }
    step();
  });
}

// ===========================
// Texture Preloading
// ===========================
function preloadNextBoxTextures() {
  const nextIndex = (currentBoxIndex + 1) % TEXTURE_BASES.length;
  const nextBase = TEXTURE_BASES[nextIndex];
  const loader = new THREE.TextureLoader();
  console.log(`Preloading textures for ${nextBase}`);
  const sides = ['front', 'right', 'back', 'top', 'left', 'bottom'];
  sides.forEach(side => loader.load(`./assets/${nextBase}_${side}.png`));
}

// ===========================
// NEW: Continuous Sequence Mode
// ===========================

/**
 * Starts the 3-second "hold" timer, which will
 * trigger the 1-second transition when it finishes.
 */
function startContinuousSequence() {
  if (isTransitioning) return; // Don't start if already transitioning
  
  stopFacesSequence(); // Make sure other mode is off
  
  // Set duration and start time
  currentBoxDurationMs = TOTAL_CONTINUOUS_DURATION_MS;
  boxStartTime = performance.now(); 

  // Clear any existing timer
  if (continuousIntervalId) clearTimeout(continuousIntervalId);
  
  // Set the timer for the "hold" duration.
  // When it fires, run the 1-second transition.
  continuousIntervalId = setTimeout(
    runContinuousTransition, 
    CONTINUOUS_HOLD_DURATION_MS
  );
}

/**
 * Stops the continuous sequence timer and any active transition.
 */
function stopContinuousSequence() {
  if (continuousIntervalId) clearTimeout(continuousIntervalId);
  continuousIntervalId = null;
  
  // This flag will stop the transitionStep() animation loop
  isTransitioning = false; 
  
  // Clean up any stray "next" box that was loading
  if (nextBoxMesh) {
    scene.remove(nextBoxMesh);
    nextBoxMesh = null;
  }
}

/**
 * This is the 1-second "Spin & Fade" transition.
 */
async function runContinuousTransition() {
  if (isTransitioning || !autoPlay) return;
  isTransitioning = true;
  
  const oldBox = boxMesh;
  
  // 1. Asynchronously load the *next* box (transparent)
  const nextIndex = (currentBoxIndex + 1) % TEXTURE_BASES.length;
  nextBoxMesh = await createBoxMesh(TEXTURE_BASES[nextIndex], true);
  if (!nextBoxMesh) {
    isTransitioning = false;
    return; // Failed to load next box
  }
  
  // Add new box to scene (it's invisible)
  nextBoxMesh.rotation.y = 0; // Will spin with old box
  scene.add(nextBoxMesh);

  // Update UI for the *incoming* box
  currentBoxIndex = nextIndex;
  updateActiveSidebarItem(currentBoxIndex);
  updateInfoOverlay(currentBoxIndex);
  preloadNextBoxTextures(); // Preload the *next-next* box

  // 2. Start the animation loop
  const transitionStartTime = performance.now();
  const oldBoxStartRotation = oldBox ? oldBox.rotation.y : 0;
  // One full rotation
  const targetRotation = oldBoxStartRotation + (Math.PI * 2);

  function transitionStep() {
    // If user paused or clicked a new box, stop this loop
    if (!isTransitioning) {
      if (oldBox) scene.remove(oldBox);
      if (nextBoxMesh) scene.remove(nextBoxMesh);
      return;
    }
    
    const now = performance.now();
    let t = (now - transitionStartTime) / CONTINUOUS_TRANSITION_DURATION_MS;
    t = Math.min(1, t);
    const easedT = easeInOutQuad(t);
    
    // --- CORRECTED OPACITY LOGIC ---
    // We split the transition into two halves.
    // t_norm is a normalized 0-1 value *for the current half*.
    let oldBoxOpacity, newBoxOpacity;

    if (t < 0.5) {
      // First half: Fade OUT old box
      const t_norm = t; // FIX: Map [0, 0.5] to [0, 1]
      oldBoxOpacity = 1 - easeInOutQuad(t_norm);
      newBoxOpacity = 0;
    } else {
      // Second half: Fade IN new box
      const t_norm = (t - 0.5); // FIX: Map [0.5, 1] to [0, 1]
      oldBoxOpacity = 0;
      newBoxOpacity = easeInOutQuad(t_norm);
    }
    // --- END CORRECTED OPACITY LOGIC ---

    // Calculate rotation (this still uses the full easedT for a smooth 1s spin)
    const currentRotation = oldBoxStartRotation + (targetRotation - oldBoxStartRotation) * easedT;

    // Animate old box (fade out & spin)
    if (oldBox) {
      // FIX: Use .material (singular)
      // UPDATED: Use new opacity logic
      oldBox.material.forEach(m => m.opacity = oldBoxOpacity);
      oldBox.rotation.y = currentRotation;
    }

    // Animate new box (fade in & spin)
    if (nextBoxMesh) {
      // FIX: Use .material (singular)
      // UPDATED: Use new opacity logic
      nextBoxMesh.material.forEach(m => m.opacity = newBoxOpacity);
      nextBoxMesh.rotation.y = currentRotation;
    }

    // Check for completion
    if (t < 1) {
      requestAnimationFrame(transitionStep);
    } else {
      // --- Transition is Done ---
      isTransitioning = false;
      
      // 1. Clean up old box
      if (oldBox) scene.remove(oldBox);
      
      // 2. Promote nextBoxMesh to be the main boxMesh
      boxMesh = nextBoxMesh;
      nextBoxMesh = null;
      
      // 3. Ensure new box is in a perfect state
      boxMesh.rotation.y = 0; // Reset rotation to 0 for the hold
      // FIX: Use .material (singular)
      boxMesh.material.forEach(m => { 
        m.opacity = 1; 
        m.transparent = false; 
      });
      
      // 4. --- THIS IS THE FIX ---
      // Recalculate camera distance for the new box's dimensions
      fitCameraToBox();
      // --- END OF FIX ---

      // 5. Reset camera to 'front' view (in case user moved it)
      // This will now use the *new* dynamicCameraDistance from the fix above
      const pos = cameraPosForFace('front'); // CHANGED from 'default'
      moveCameraTo(pos.x, pos.y, pos.z, 300);
      
      // 6. If autoplay is still on, schedule the next cycle
      if (autoPlay) {
        startContinuousSequence();
      }
    }
  }
  
  // Start the animation
  transitionStep();
}


// ===========================
// Faces Sequence Mode
// ===========================
function cameraPosForFace(face) {
  const d = dynamicCameraDistance;
  switch (face) {
    case "front": return { x: 0, y: 0, z: d };
    case "right": return { x: d, y: 0, z: 0 };
    case "back": return { x: 0, y: 0, z: -d };
    case "top": return { x: 0, y: d, z: 0 };
    case "left": return { x: -d, y: 0, z: 0 };
    case "bottom": return { x: 0, y: -d, z: 0 };
    default: return { x: d * 0.7, y: d * 0.5, z: d * 0.7 }; // Default angled view
  }
}
async function showFaceByName(face) {
  // Don't rotate box for faces mode, just move camera
  // await rotateBoxTo(0, 200); 
  if (boxMesh) boxMesh.rotation.y = 0;
  
  const pos = cameraPosForFace(face);
  await moveCameraTo(pos.x, pos.y, pos.z, 600);
}
async function startFacesSequence() {
  if (faceSequenceRunning || !autoPlay) return;
  
  stopContinuousSequence(); // Make sure other mode is off
  
  faceSequenceRunning = true;
  facesIndex = 0;
  boxStartTime = performance.now();
  currentBoxDurationMs = FACE_SEQUENCE_DURATION;

  await showFaceByName(FACE_ORDER[facesIndex]);
  runFaceStep();
}
function runFaceStep() {
  if (!faceSequenceRunning || !autoPlay) return;
  
  facesIntervalId = setTimeout(async () => {
    facesIndex++;
    if (facesIndex >= FACE_ORDER.length) {
      // End of sequence. The main `animate` loop will
      // now see frac >= 1 and call nextBox()
      // ...but we removed that logic.
      // Let's call nextBox() manually.
      nextBox();
    } else {
      await showFaceByName(FACE_ORDER[facesIndex]);
      runFaceStep(); // Schedule next face
    }
  }, FACE_DURATION);
}
function stopFacesSequence() {
  faceSequenceRunning = false;
  if (facesIntervalId) clearTimeout(facesIntervalId);
  facesIntervalId = null;
}

// ===========================
// Sidebar Logic
// ===========================
function populateSidebar() {
  const list = document.getElementById("sidebarList");
  list.innerHTML = "";
  TEXTURE_BASES.forEach((base, idx) => {
    const item = document.createElement("div");
    item.innerHTML = `<strong>${base}</strong>`;
    item.dataset.index = idx; // Add data-index for easy selection
    item.addEventListener("click", async () => {
      document.getElementById("sidebar").classList.remove("open"); // Close sidebar
      handleUserInteractionStart(); // Pause autoplay
      await applySetByIndex(idx);
      handleUserInteractionEnd(); // Restart idle timer
    });
    list.appendChild(item);
  });
}

function updateActiveSidebarItem(index) {
  const list = document.getElementById("sidebarList");
  if (!list) return;
  
  const currentlyActive = list.querySelector(".active-item");
  if (currentlyActive) {
    currentlyActive.classList.remove("active-item");
  }
  
  const newActiveItem = list.querySelector(`div[data-index="${index}"]`);
  if (newActiveItem) {
    newActiveItem.classList.add("active-item");
  }
}

function updateInfoOverlay(index) {
  const overlay = document.getElementById("infoOverlay");
  if (!overlay) return; // Safety check
  
  const base = TEXTURE_BASES[index];
  const dims = boxDimensions[base];
  
  if (dims) {
    overlay.innerHTML = `<strong>${base}</strong><br>${dims.length_mm}mm x ${dims.breadth_mm}mm x ${dims.height_mm}mm`;
    overlay.style.display = 'block';
  } else {
    overlay.style.display = 'none';
  }
}


// ===========================
// Buttons (Play/Pause/Mode)
// ===========================
document.getElementById("playBtn").addEventListener("click", () => {
  autoPlay = true;
  if (rotationMode === "continuous") {
    startContinuousSequence();
  } else {
    startFacesSequence();
  }
  updatePlayPauseUI();
  // boxStartTime = performance.now(); // Reset timer on play
});
document.getElementById("pauseBtn").addEventListener("click", () => {
  autoPlay = false;
  stopContinuousSequence();
  stopFacesSequence();
  updatePlayPauseUI();
});
function updatePlayPauseUI() {
  document.getElementById("playBtn").style.display = autoPlay ? "none" : "block";
  document.getElementById("pauseBtn").style.display = autoPlay ? "block" : "none";
}

// ===========================
// Mode Toggle Button
// =S==========================
const modeToggleBtn = document.getElementById("modeToggleBtn");
modeToggleBtn.addEventListener("click", () => {
  // Stop all current activities
  handleUserInteractionStart(); // This pauses everything
  
  if (rotationMode === "continuous") {
    // --- Switching TO Faces Mode ---
    rotationMode = "faces";
    modeToggleBtn.textContent = "Mode: Faces";
    currentBoxDurationMs = FACE_SEQUENCE_DURATION;
    // Reset box rotation to 0
    if(boxMesh) boxMesh.rotation.y = 0;
    // Move camera to default view
    const pos = cameraPosForFace('default');
    moveCameraTo(pos.x, pos.y, pos.z, 300);

  } else {
    // --- Switching TO Continuous Mode ---
    rotationMode = "continuous";
    modeToggleBtn.textContent = "Mode: Continuous";
    currentBoxDurationMs = TOTAL_CONTINUOUS_DURATION_MS;
    // Reset box rotation to 0
    if(boxMesh) boxMesh.rotation.y = 0;
    // Move camera to default view
    // --- UPDATED LOGIC ---
    const pos = cameraPosForFace('front'); // CHANGED from 'default'
    moveCameraTo(pos.x, pos.y, pos.z, 300); // FIX: Was pos.g, changed to pos.y
  }
  
  // Reset progress bar and timers
  boxStartTime = performance.now();
  updateProgressBar(0);
  
  // Restart idle timer, which will auto-play if enabled
  handleUserInteractionEnd();
});

// ===========================
// Next Box (for Faces Mode)
// ===========================
async function nextBox() {
  // This is now primarily used by Faces mode
  currentBoxIndex = (currentBoxIndex + 1) % TEXTURE_BASES.length;
  await applySetByIndex(currentBoxIndex);
}

// ===========================
// Progress Bar
// ===========================
function updateProgressBar(frac) {
  const el = document.getElementById("progressBar");
  if (!el) return;
  // Use 'transition: none' to force-set width for non-linear updates
  // (like resetting to 0) and 'transition: width 0.1s linear' for smooth filling
  if (frac === 0) {
    el.style.transition = 'none';
  } else {
    el.style.transition = 'width 0.1s linear';
  }
  el.style.width = `${(frac * 100).toFixed(2)}%`;
}

// ===========================
// Run Init
// ===========================
init();

