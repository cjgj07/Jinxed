// ============================================================================
// ★★★ THIS IS THE ONLY FILE YOU NEED TO EDIT ★★★
//
// Paste your Firebase web app config below. Get it from:
//   Firebase console → Project settings (gear icon) → General
//   → "Your apps" → the </> web app → "SDK setup and configuration" → Config
//
// Full walkthrough with screenshots-level detail: see SETUP.md, step 5.
//
// A filled-in config looks like this (values are examples, use YOURS):
//
//   export const firebaseConfig = {
//     apiKey: "AIzaSyB1a2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q",
//     authDomain: "jinxed-party.firebaseapp.com",
//     databaseURL: "https://jinxed-party-default-rtdb.europe-west1.firebasedatabase.app",
//     projectId: "jinxed-party",
//     storageBucket: "jinxed-party.appspot.com",
//     messagingSenderId: "123456789012",
//     appId: "1:123456789012:web:abc123def456"
//   };
//
// NOTE: the apiKey is NOT a secret — it identifies your project, it doesn't
// grant access. Access control is done by the database security rules.
// ============================================================================

export const firebaseConfig = {
  apiKey: "AIzaSyDcOf2sDA1M7ttSJUWpMp9LhXOSIhg7fpo",
  authDomain: "game1-multiplayer-12a70.firebaseapp.com",
  databaseURL: "https://game1-multiplayer-12a70-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "game1-multiplayer-12a70",
  storageBucket: "game1-multiplayer-12a70.firebasestorage.app",
  messagingSenderId: "858160074383",
  appId: "1:858160074383:web:501851eaebcd67b1d6aafa"
};

// Used by main.js to show a friendly setup screen instead of a cryptic crash.
export function configIsPlaceholder() {
  return Object.values(firebaseConfig).some(v => String(v).includes("PASTE_YOUR"));
}
