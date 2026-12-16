// Public web config for the hotel Firebase project.
// The web API key identifies the project; it does not authorise anything on its
// own. Firestore security rules decide what a signed-in staff member may do.
window.HOTEL_FB = {
  apiKey: "AIzaSyAEtate8XpI90CvnbsatCrnm8z497sJF9o",
  authDomain: "hotel-system-8d90a.firebaseapp.com",
  projectId: "hotel-system-8d90a",
  storageBucket: "hotel-system-8d90a.firebasestorage.app",
  messagingSenderId: "305339078081",
  appId: "1:305339078081:web:bb730f340b09d7e7200b40",
  measurementId: "G-PLBCP128BW",
  // Signing in with this address creates the first CEO record by itself.
  // The same address is in firestore.rules; change both together.
  ownerEmail: "asiimwederick426@gmail.com"
};
