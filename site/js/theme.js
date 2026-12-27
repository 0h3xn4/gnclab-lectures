// Timing limits of the app in one place (colours, type, sizes and spacing: style.css :root).
export const TIMING = {
  slowRedraw: 700,         // ms: an explorer redraw longer than this says "Updating…"
  codeSaveDelay: 400,      // ms after the last key press: the code is saved on the phone
  placeSaveDelay: 400,     // ms after scrolling stops: the place in the lesson is saved
  watchSaveEvery: 5000,    // ms: the video position is saved this often while it plays
  restoredRefresh: 800,    // ms: Progress redraws this long after a backup was loaded
  graderTimeout: 300000,   // ms: a check run stops after this (as adcs-academy check, ADCS_ACADEMY_CHECK_TIMEOUT)
  ownCellTimeout: 120000,  // ms: a lesson cell that runs the learner's code stops after this
  keepInView: 1500,        // ms: a new result is kept in view this long while the page settles
  busyIndicator: 1000,     // ms: a wait longer than this shows a busy line with a bar
  cancelAfter: 10000,      // ms: a wait longer than this offers Stop
};
