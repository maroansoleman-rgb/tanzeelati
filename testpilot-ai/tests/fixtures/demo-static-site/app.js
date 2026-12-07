console.error("Demo fixture: deliberate console error on load");
document.addEventListener("DOMContentLoaded", function () {
  document.getElementById("boom").addEventListener("click", function () { undefinedFunction(); });
});
