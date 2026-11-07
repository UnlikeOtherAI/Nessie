// A saved theme name is not the current account/team's appearance. Keep the
// existing waiting surface neutral until ThemeProvider has reconciled the live
// session and appearance. It applies the full palette before mounting screens.
;(function () {
  document.documentElement.dataset.appearance = 'pending'
})()
