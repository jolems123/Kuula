import {AppError} from "../middleware/error-handler.js";
import {digest,opaqueReference} from "./tibapay-intake.js";
const hex=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export function parseHospitalDestination(body:Record<string,unknown>,now=new Date()){
 const hospitalRef=opaqueReference(body.hospitalRef), observedAt=new Date(String(body.observedAt||""));
 if(!Number.isFinite(observedAt.getTime())||observedAt.getTime()>now.getTime()+30000||now.getTime()-observedAt.getTime()>300000||!hex(body.sourceHash))throw new AppError("Invalid or stale destination snapshot",400);
 if(body.verified===false){
  if(body.accountHash!==null||body.network!==null||body.maskedAccount!==null||body.sourceVerifiedAt!==null)throw new AppError("Unexpected unverified destination fields",400);
  return {hospitalRef,sourceHash:body.sourceHash,observedAt,accountHash:null,network:null,maskedAccount:null,sourceVerifiedAt:null};
 }
 const network=body.network,maskedAccount=body.maskedAccount,sourceVerifiedAt=new Date(String(body.sourceVerifiedAt||""));
 if(body.verified!==true||!hex(body.accountHash)||(network!=="mtn"&&network!=="airtel")||typeof maskedAccount!=="string"||!/^\*{4}\d{4}$/.test(maskedAccount)||!Number.isFinite(sourceVerifiedAt.getTime())||sourceVerifiedAt>observedAt)throw new AppError("Invalid verified destination evidence",400);
 return {hospitalRef,sourceHash:body.sourceHash,observedAt,accountHash:body.accountHash,network,maskedAccount,sourceVerifiedAt};
}
export function destinationAccountHash(network:string,phone:string){return digest(JSON.stringify([network,phone]));}
export function sourceIsFresh(row:{accountHash:string|null;observedAt:Date;sourceVerifiedAt:Date|null},now=new Date()){
 return !!row.accountHash&&!!row.sourceVerifiedAt&&now.getTime()-row.observedAt.getTime()<=15*60000&&now.getTime()-row.sourceVerifiedAt.getTime()<=90*86400000;
}
