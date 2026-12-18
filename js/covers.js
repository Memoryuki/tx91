/* Posters are generated once on the server. Lists never open original media. */
(function () {
  'use strict';
  window.TX91Covers = {observe:function (host) {
    var images=host.querySelectorAll('.vthumb img');
    images.forEach(function(img,i){img.decoding='async';if(i<4){img.loading='eager';img.fetchPriority='high';}img.addEventListener('error',function(){var icon=document.createElement('span');icon.className='vemoji';icon.textContent='▧';img.replaceWith(icon);},{once:true});});
  }};
})();
