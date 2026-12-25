// Keep HTTPS hrefs for copying, modified clicks and the explicit browser fallback.
function discordAppLink(href){
  const match=/^https:\/\/discord\.com(\/channels\/(?:@me|\d+)\/\d+(?:\/\d+)?)\/?(?:[?#].*)?$/.exec(href);
  return match?'discord://-'+match[1]:null;
}

function openPortalLink(href){
  const uri=discordAppLink(href);
  if(!uri){
    window.open(href,'_blank','noopener');
    return;
  }
  const notice=document.getElementById('discordFallback');
  notice.querySelector('a').href=href;
  notice.hidden=false;
  clearTimeout(openPortalLink.timer);
  openPortalLink.timer=setTimeout(()=>{notice.hidden=true},15000);
  try{window.location.assign(uri)}catch{/* The web link remains available. */}
}

if(typeof document!=='undefined'){
  const notice=document.getElementById('discordFallback');
  notice.querySelector('button').onclick=()=>{notice.hidden=true};
  notice.querySelector('a').onclick=()=>{notice.hidden=true};
  document.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const link=event.target.closest('a[href]');
    if(!link||notice.contains(link)||!discordAppLink(link.href))return;
    event.preventDefault();
    openPortalLink(link.href);
  });
}
if(typeof module!=='undefined')module.exports={discordAppLink};
