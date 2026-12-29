;(function () {
  const dark = window.matchMedia('(prefers-color-scheme: dark)')
  const known = (value) => (value === 'light' || value === 'dark' ? value : 'system')

  // Held here too, so that a choice still counts for this visit where storage is blocked.
  let choice = 'system'
  try {
    choice = known(window.localStorage.getItem('futurelab.theme'))
  } catch {
    // The system setting applies.
  }

  function apply() {
    const theme = choice !== 'system' ? choice : dark.matches ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#141218' : '#FAF9FB')
  }

  apply()
  dark.addEventListener('change', apply)

  // The app changes the theme through this, so that these rules are written only once.
  window.futureLabTheme = {
    choice: () => choice,
    apply(next) {
      choice = known(next)
      apply()
    },
  }
})()
