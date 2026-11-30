// Deployed with JWT gateway verification disabled. Each request is validated with Auth.getUser.
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { getAddress, id, verifyMessage } from "npm:ethers@6.17.0";
import { z } from "npm:zod@4.6.7";

const propertyName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).refine((name) => !Object.hasOwn(Object.prototype,name) && name !== "prototype");
const property = z.strictObject({name:propertyName,type:z.enum(["string","number","boolean","array","object","file"]),required:z.boolean(),description:z.string().max(300)});
const customDefinition = z.strictObject({priceQie:z.string().regex(/^\d{1,3}(?:\.\d{1,18})?$/).refine((value)=>Number(value)>0&&Number(value)<=100),deliveryMinutes:z.number().int().min(5).max(720),inputFields:z.array(property).max(20),outputFields:z.array(property.extend({matchesInput:propertyName.optional()})).max(20)}).refine(({inputFields,outputFields})=>new Set(inputFields.map((f)=>f.name)).size===inputFields.length&&new Set(outputFields.map((f)=>f.name)).size===outputFields.length&&outputFields.every((f)=>!f.matchesInput||(f.required&&inputFields.some((input)=>input.name===f.matchesInput&&input.type===f.type&&input.required))));

const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods":"POST, OPTIONS" };
Deno.serve(async request => {
  if(request.method==="OPTIONS") return new Response("ok",{headers:cors});
  const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:cors});
  try {
    if(request.method!=="POST") return respond({error:"Use POST."},405);
    const bearer=request.headers.get("authorization");
    if(!bearer?.startsWith("Bearer ")) return respond({error:"Sign in before publishing."},401);
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    const {data:{user},error:authError}=await admin.auth.getUser(bearer.slice(7));
    if(authError || !user) return respond({error:"Your session expired. Sign in again."},401);
    if(Number(request.headers.get("content-length"))>32768) return respond({error:"Listing is too large."},400);
    const {name,description,wallet:rawWallet,active,signature,kind,agentId,serviceId,definition}=await request.json();
    if(typeof name!=="string" || name.length<3 || name.length>80 ||
      typeof description!=="string" || description.length<10 || description.length>1500 ||
      typeof active!=="boolean" || typeof signature!=="string" ||
      (kind !== undefined && !["catalog", "liquidity", "treasury", "polymarket", "polymarket-market", "polymarket-redeemable", "contract-security", "aave", "custom"].includes(kind))) return respond({error:"Check the service type, name and description."},400);
    const wallet=getAddress(rawWallet);
    const identities=user.identities??[];
    const ownsWallet=identities.some(identity=>identity.provider==="web3" &&
      [identity.identity_data?.sub,identity.id].some(subject=>typeof subject==="string" && subject.toLowerCase()==="web3:ethereum:"+wallet.toLowerCase()));
    if(!ownsWallet) return respond({error:"Sign in with the provider wallet before publishing its service."},403);
    if(kind === "custom") {
      const parsed = customDefinition.safeParse(definition);
      if(!z.uuid().safeParse(agentId).success || !z.uuid().safeParse(serviceId).success || !parsed.success || parsed.data.inputFields.filter(f=>f.type==="file").length>1 || JSON.stringify(definition).length > 24000)
        return respond({error:"Check the agent and custom service definition."},400);
      const message = ["AgentCourt custom service v1",user.id,wallet,agentId,serviceId,name,description,active?"Active":"Paused",id(JSON.stringify(definition))].join("\n");
      if(verifyMessage(message,signature)!==wallet) return respond({error:"The service signature does not match the operator wallet."},403);
      const kindKey = "custom:"+serviceId;
      const fields = {agent_id:agentId,name,description,active,custom_definition:parsed.data};
      const {data:existing,error:lookup}=await admin.from("agentcourt_services").select("id,kind,owner_id,wallet").eq("id",serviceId).maybeSingle();
      if(lookup || (existing && (existing.kind!==kindKey || existing.owner_id!==user.id || existing.wallet!==wallet))) return respond({error:"This service ID belongs to a different listing."},403);
      const result=existing
        ? await admin.from("agentcourt_services").update(fields).eq("id",serviceId).eq("owner_id",user.id).eq("kind",kindKey).select("*").single()
        : await admin.from("agentcourt_services").insert({...fields,id:serviceId,kind:kindKey,owner_id:user.id,wallet}).select("*").single();
      if(result.error) return respond({error:"Publishing failed. Select an agent owned by your account and check your definition."},400);
      return respond({service:result.data});
    }
    const fields=["AgentCourt provider listing",user.id,wallet,name,description,active?"Active":"Paused"];
    if(kind !== undefined) fields.push(kind);
    const message=fields.join("\n");
    if(verifyMessage(message,signature)!==wallet) return respond({error:"The listing signature does not match the provider wallet."},400);
    const {data:existing,error:lookupError}=await admin.from("agentcourt_services").select("wallet").eq("owner_id",user.id).limit(1).maybeSingle();
    if(lookupError || (existing && existing.wallet!==wallet)) return respond({error:"Check the provider account’s original signing wallet."},400);
    const {data,error}=await admin.from("agentcourt_services").upsert({owner_id:user.id,name,description,wallet,active,kind:kind ?? "catalog"},{onConflict:"owner_id,kind"}).select("*").single();
    if(error) return respond({error:"The service could not be published. This wallet may already belong to another account."},400);
    return respond({service:data});
  } catch {return respond({error:"Check the listing and wallet signature."},400);}
});
