// Public Firebase settings for SUMMIT. (D54). These values are public by design: Firebase web config
// and the App Check site key are meant to sit in website code. They are NOT secrets.
// The AssemblyAI key and the invite code stay in Secret Manager and never go in this file.
//
// Fill in from the Firebase console once, then push:
//   - config: Project settings > Your apps > Web app > "SDK setup and configuration" > Config
//   - appCheckSiteKey: Build > App Check > Apps > your web app (reCAPTCHA Enterprise site key)
// Until both are filled in, nothing is sent: the test page shows a "not connected yet" note and the
// app's review screen simply keeps the self-check (no transcript section).
window.SUMMIT_FIREBASE = {
  config: {
    apiKey: "AIzaSyC9srmpCSGJnrgdDz4-u6-7w7xGC6A9I1Q", // public web key (identifies the project; App Check and the invite code protect the helper)
    authDomain: "summit-app-c1417.firebaseapp.com",
    projectId: "summit-app-c1417",
    storageBucket: "summit-app-c1417.firebasestorage.app",
    messagingSenderId: "403504827492",
    appId: "1:403504827492:web:635af27bf2fce5d3bae371",
  },
  appCheckSiteKey: "",
  functionsRegion: "us-central1",
};
