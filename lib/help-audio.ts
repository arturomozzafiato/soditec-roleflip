import {createHmac,timingSafeEqual} from 'node:crypto';
import {secret} from './store';
function signature(id:string,text:string,expires:number) {
 return createHmac('sha256',secret('cookie-key')).update(JSON.stringify(['help-audio',id,text,expires])).digest('hex');
}
export function grantHelpAudio(id:string,text:string){
 const expires=Date.now()+300000;
 return expires+'.'+signature(id,text,expires);
}
export function validHelpAudio(id:string,text:string,ticket:unknown){
 if(typeof ticket!=='string'||!/^\d{13}\.[0-9a-f]{64}$/.test(ticket))return false;
 const [time,mac]=ticket.split('.'),expires=Number(time);
 return expires>=Date.now() && timingSafeEqual(Buffer.from(mac),Buffer.from(signature(id,text,expires)));
}
