const fs=require('node:fs'),path=require('node:path');
function ledger(dir){
  const folder=path.join(dir,'discord-receipts');
  function file(id){
    if(typeof id!=='string'||!/^\d{17,20}$/.test(id))throw Error('Invalid message');
    return path.join(folder,id);
  }
  function reserved(id){return typeof id==='string'&&/^\d{17,20}$/.test(id)&&fs.existsSync(file(id))}
  function reserve(a,operation){
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const dest=file(a.replyItem);
    try{fs.writeFileSync(dest,operation,{mode:0o600,flag:'wx'});return true}
    catch(e){if(e.code==='EEXIST')return false;throw e}
  }
  // Only an explicit preview proves there was no submission.
  function releasePreview(a,operation){
    const dest=file(a.replyItem);
    if(fs.readFileSync(dest,'utf8')!==operation)throw Error('Operation changed');
    fs.unlinkSync(dest);
  }
  return {reserved,reserve,releasePreview};
}
module.exports={ledger};
