'use strict';
const {clean}=require('./mcp-replies');
const prompt=require('./public/voice-prompt');
async function generate({system,input}){
  const {Anthropic}=require('@anthropic-ai/sdk');
  const client=new Anthropic({maxRetries:0,timeout:30000});
  const response=await client.messages.create({model:process.env.DISCORD_DRAFT_MODEL,max_tokens:400,
    system,messages:[{role:'user',content:input}]});
  if(response.stop_reason!=='end_turn'||response.content.length!==1)throw Error('Incomplete draft');
  return clean(response.content[0].text);
}
module.exports={prompt,generate};
