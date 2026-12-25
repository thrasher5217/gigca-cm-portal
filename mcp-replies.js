'use strict';
const {randomUUID,createHash}=require('node:crypto');
const snow=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
const fail=(message,status=409)=>{throw Object.assign(new Error(message),{publicStatus:status})};
const blocked='This conversation changed or is unavailable. Open Discord and review it again.';
const uncertain='Delivery unverified. Check Discord before taking any further action. No automatic retry.';
function checkedHistory(data,a){
  if(data?.canPost!==true||data.chatId!==a.channelId||!Array.isArray(data.messages)||!data.messages.length)fail(blocked);
  const messages=data.messages.map(m=>{
    if(!snow(m.messageId)||typeof m.mine!=='boolean'||typeof m.text!=='string'||
       m.url!=='https://discord.com/channels/'+[a.guildId,a.channelId,m.messageId].join('/'))fail(blocked);
    return {id:m.messageId,mine:m.mine,text:m.text,sender:String(m.sender||'').slice(0,100)};
  }).sort((x,y)=>x.id.length-y.id.length||x.id.localeCompare(y.id));
  const last=messages.at(-1);
  if(last.id!==a.replyItem||last.mine||!last.sender||!last.text.trim()||new Set(messages.map(x=>x.id)).size!==messages.length)fail(blocked);
  const digest=createHash('sha256').update(JSON.stringify(messages)).digest('hex');
  return {last,digest,channel:String(data.channel||a.channelId).slice(0,120),
    context:messages.map(m=>({speaker:m.mine?'self':'other',sender:m.sender,text:m.text.slice(0,1500)}))};
}
function clean(text){
  if(typeof text!=='string'||!text.trim()||text.length>2000||/@everyone|@here|<@|\u0000/i.test(text))
    fail('Use plain text without additional mentions, up to 2,000 characters.',400);
  return text;
}
function service({enabled,resolve,read,send,reserve,releasePreview,finish,now=Date.now}){
  const reviews=new Map();
  function check(a){
    if(!enabled())fail('Connect Launchpoint on Railway to use Discord replies.',503);
    if(![a.guildId,a.channelId,a.replyItem].every(snow)||!['capcut','yri','coaches'].includes(a.campaign))fail(blocked);
    const target=resolve(a);
    if(!target?.context?.length)fail(blocked);
    return target;
  }
  async function current(a){
    check(a);
    let data;
    try{data=await read(a.channelId)}catch{fail('Cannot check this channel live. Open Discord to review it.',503)}
    const history=checkedHistory(data,a);
    return {...history,audience:check(a).audience};
  }
  function ticket(item){
    for(const [id,x] of reviews)if(x.until<=now())reviews.delete(id);
    if(reviews.size>=50)fail('Too many open reviews. Wait two minutes.',429);
    const id=randomUUID();
    reviews.set(id,{...item,until:now()+120000});
    const {a,h,args}=item;
    return {id,channel:h.channel,sender:h.last.sender,latest:h.last.text,text:args.text,
      url:'https://discord.com/channels/'+[a.guildId,a.channelId,a.replyItem].join('/'),preview:item.preview};
  }
  async function review(a,text){
    clean(text);
    const h=await current(a);
    return ticket({a,h,args:{provider:'discord',chatId:a.channelId,replyToMessageId:a.replyItem,text,operationId:randomUUID()}});
  }
  async function confirm(id){
    const item=reviews.get(id);
    reviews.delete(id);
    if(!item||item.until<=now())fail('Review expired. Check the reply again.');
    const {a,h,args}=item;
    let fresh;
    try{fresh=await current(a)}catch{fail('Live check failed or the conversation changed. Nothing was sent. Open Discord to review it.')}
    if(fresh.digest!==h.digest||fresh.channel!==h.channel||item.until<=now())fail(blocked);
    if(!reserve(a,args.operationId))fail('Already submitted or awaiting verification. Check Discord.');
    let result;
    try{result=await send(args)}catch{fail(uncertain,502)}
    if(!args.confirm_token&&typeof result?.confirm_token==='string'&&result.confirm_token){
      if(result.messageId||result.submitted||result.delivered||result.sent||
         (result.status&&!['preview','needs_confirmation','confirmation_required'].includes(result.status)))fail(uncertain,502);
      releasePreview(a,args.operationId);
      const p=result.preview;
      if(!p||typeof p!=='object'||p.chatId!==args.chatId||p.text!==args.text||
        p.replyToMessageId!==args.replyToMessageId||typeof p.account!=='string'||!p.account)fail('Unable to verify MCP preview. Nothing confirmed.');
      return ticket({a,h,args:{...args,confirm_token:result.confirm_token},preview:p.account});
    }
    const verified=result?.chatId===args.chatId&&snow(result.messageId)&&BigInt(result.messageId)>BigInt(a.replyItem)&&
      ['sent','delivered'].includes(result.status);
    if(!verified)fail(uncertain,502);
    finish(a,h,args,result.messageId);
    return {delivered:true};
  }
  return {current,review,confirm};
}
function routes(app,api){
  function post(path,run){
    app.post('/api/discord-reply/'+path,async(req,res)=>{
      res.set('Cache-Control','private, no-store');
      try{res.json(await run(req.body||{}))}
      catch(e){res.status(e.publicStatus||503).json({error:e.publicStatus?e.message:'Reply unavailable. Check Discord before retrying.'})}
    });
  }
  post('draft',async({target,guide,local})=>{
    const voice=require('./voice-draft');
    const history=await api.current(target||{});
    if(local===true)return {context:history.context,audience:history.audience};
    const prompt=voice.prompt(guide,history);
    if(!process.env.ANTHROPIC_API_KEY||!process.env.DISCORD_DRAFT_MODEL)
      fail('Local AI is unavailable. Railway needs ANTHROPIC_API_KEY and DISCORD_DRAFT_MODEL for cloud drafts.',503);
    return {answer:await voice.generate(prompt)};
  });
  post('review',({target,text})=>api.review(target||{},text));
  post('confirm',({id})=>api.confirm(id));
}
module.exports={service,routes,clean,checkedHistory};
