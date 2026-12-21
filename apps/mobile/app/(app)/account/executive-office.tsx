import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { officeOptions, type OfficeKey, type OfficeView } from "../../../../../shared/executive-office";
import { useMobileApi } from "../../../src/hooks/useMobileApi";
import { ErrorState, LoadingState } from "../../../src/components/MemberScreen";
import { colors, layout, typography } from "../../../src/theme";

const names = {auto:"Automatic", retention:"Retention", growth:"Acquisition", recovery:"Recovery"};
const date = (t:number)=>new Date(t).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
function Metric({name,value}:{name:string;value:string|number}){
 return <View style={s.row}><Text style={s.copy}>{name}</Text><Text style={s.value}>{value}</Text></View>;
}
function Button({label,selected,busy,action}:{label:string;selected?:boolean;busy?:boolean;action:()=>void}){
 return <Pressable accessibilityRole="button" accessibilityState={{selected,disabled:busy}} disabled={busy} onPress={action}
  style={({pressed})=>[s.button,selected&&s.active,(pressed||busy)&&s.dim]}>
    <Text style={[s.label,selected&&s.dark]}>{label}</Text>
 </Pressable>;
}
export default function ExecutiveOffice(){
 const api=useMobileApi();
 return <Office key={api.accountIdentity}/>;
}
function Office(){
 const api=useMobileApi();
 const [data,setData]=useState<OfficeView|null>(null);
 const [error,setError]=useState(false);
 const [busy,setBusy]=useState(false);
 const [linkError,setLinkError]=useState(false);
 const [now,setNow]=useState(Date.now);
 const generation=useRef(0);
 const clear=useCallback(()=>{generation.current++;setData(null);setBusy(false);setError(false);},[]);
 const load=useCallback(async(change?:{key:OfficeKey;value:string;revision:number})=>{
  const seq=++generation.current;
  setError(false);setBusy(true);
  try{
   const next=change?await api.setOffice(change.key,change.value,change.revision):await api.getOffice();
   if(seq===generation.current){setData(next);setNow(Date.now());}
  }catch{
   if(seq===generation.current){setData(null);setError(true);}
  }finally{if(seq===generation.current)setBusy(false);}
 },[api]);
 useFocusEffect(useCallback(()=>{
  if(AppState.currentState==="active"||AppState.currentState==null)void load();
  const sub=AppState.addEventListener("change",state=>{if(state==="active")void load();else clear();});
  return ()=>{sub.remove();clear();};
 },[clear,load]));
 useEffect(()=>{const id=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(id);},[]);
 if(error)return <View style={s.page}><ErrorState message="Office unavailable. Check your owner account and refresh." onRetry={()=>void load()}/></View>;
 if(!data)return <LoadingState label="Checking owner access…"/>;
 const {summary:d,policy:p,pending,revision}=data;
 const f=d.finance,o=d.operations,c=d.campaign;
 const late=now-d.updated>7200000,paused=p.pause==="on";
 const change=(key:OfficeKey,value:string)=>{if(!busy)void load({key,value,revision});};
 return <ScrollView style={s.screen} contentContainerStyle={s.page}>
  <View style={s.row}><Text style={s.meta}>{date(d.updated)}</Text><Button label="Refresh" busy={busy} action={()=>void load()}/></View>
  <Text style={s.title}>{d.title}</Text><Text style={s.copy}>{d.why}</Text>
  {paused||late?<Text style={s.warning}>{paused?"Pause selected":"Check overdue"} · Last saved figures shown</Text>:null}
  <View style={s.card}><Text style={s.heading}>Memberships</Text>
   {f?<><Metric name="Apple / Google" value={f.apple+" / "+f.google}/>
    <Metric name="Set to end" value={f.ending}/><Metric name="Ending in 7 days" value={f.soon}/>
    <Metric name="Reactivated / expired · 30d" value={f.resumed+" / "+f.expired}/>
    <Metric name="Web subscriptions" value={f.web}/><Metric name="Lifetime access" value={f.lifetime}/>
    <Metric name="Billing flags" value={f.flags}/>
    <Text style={s.meta}>Current access includes scheduled endings. Checked {date(f.at)}.</Text></>:<Text style={s.copy}>Verification pending.</Text>}
  </View>
  <View style={s.card}><Text style={s.heading}>Store coverage</Text>
   {o?<><Metric name="Current stores" value={o.live}/><Metric name="States with inventory" value={o.markets}/>
    <Text style={s.meta}>Eligible for promotion · {d.held?"On hold":o.ready.join(", ")||"None"}</Text>
    {o.gaps.map(g=><Text style={s.copy} key={g}>{g}</Text>)}</>:<Text style={s.copy}>Waiting for a fresh feed.</Text>}
  </View>
  <View style={s.card}><Text style={s.heading}>Growth</Text>
   {f?<><Metric name="New accounts · 7d / prior 7d" value={f.joined+" / "+f.previous}/><Metric name="Signed-in app users · 7d" value={f.mobile}/></>:null}
   {c&&!late&&!paused&&!d.held&&now-c.reported<=7200000?<><Text style={s.meta}>Draft · {c.market}</Text><Text style={s.value}>{c.title}</Text><Text selectable style={s.copy}>{c.caption}</Text></>:<Text style={s.meta}>No current campaign to review.</Text>}
  </View>
  <Text style={s.heading}>Recent decisions</Text>
  {d.changes.map((e,i)=><View key={i}><Text style={s.meta}>{e.role} · {date(e.at)}</Text><Text style={s.copy}>{e.text}</Text></View>)}
  <View style={s.card}><Text style={s.heading}>Controls</Text>
   <Text style={s.copy}>Priority</Text>
   <View style={s.options}>{officeOptions.focus.map(v=><Button key={v} busy={busy} selected={p.focus===v} label={names[v]} action={()=>change("focus",v)}/>)}</View>
   <Text style={s.meta}>Model attempts · {d.attempts} of 2 in seven days</Text>
   <Button busy={busy} label={p.models==="on"?"Turn models off":"Turn models on"} action={()=>change("models",p.models==="on"?"off":"on")}/>
   <Button busy={busy} label={paused?"Resume scheduled work":"Pause scheduled work"} action={()=>change("pause",paused?"off":"on")}/>
   <Text accessibilityLiveRegion="polite" style={s.meta}>{pending.length?"Queued for the next hourly check.":"Changes apply at the next hourly check."} The office computer must be online.</Text>
  </View>
  <Button label="Open dashboard and Story download" action={()=>{setLinkError(false);void Linking.openURL(d.dashboard).catch(()=>setLinkError(true));}}/>
  <Text style={s.meta}>{linkError?"Couldn’t open the private dashboard.":"The private dashboard uses your ChatGPT sign-in."}</Text>
 </ScrollView>;
}
const s=StyleSheet.create({
 screen:{backgroundColor:colors.background},page:{padding:layout.gutter,paddingBottom:64,gap:16,backgroundColor:colors.background},
 title:{...typography.page,color:colors.text},heading:{...typography.section,color:colors.text},
 meta:{...typography.body,color:colors.muted,flexShrink:1},copy:{...typography.body,color:colors.text,flexShrink:1},
 warning:{...typography.body,color:colors.accent},value:{fontSize:16,fontWeight:"600",color:colors.text,fontVariant:["tabular-nums"],flexShrink:1},
 row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12},
 card:{borderColor:colors.border,backgroundColor:colors.surface,borderWidth:1,padding:16,borderRadius:layout.cardRadius,gap:12},
 options:{flexDirection:"row",flexWrap:"wrap",gap:8},button:{minHeight:46,paddingHorizontal:14,paddingVertical:11,borderWidth:1,borderColor:colors.border,borderRadius:10,alignItems:"center",justifyContent:"center",backgroundColor:colors.surfaceRaised},
 label:{...typography.body,fontWeight:"600",textAlign:"center",color:colors.accent},active:{backgroundColor:colors.accent},dark:{color:colors.background},dim:{opacity:.65},
});
