;(function () {
  const dark = window.matchMedia('(prefers-color-scheme: dark)')

  function stored() {
    try {
      return window.localStorage.getItem('futurelab.theme')
    } catch {
      return null
    }
  }

  function apply() {
    const choice = stored()
    const theme = choice === 'light' || choice === 'dark' ? choice : dark.matches ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141218' : '#FAF9FB')
  }

  apply()
  dark.addEventListener('change', apply)
})()
