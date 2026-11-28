import React, {useEffect,useState} from 'react';
import {Alert,Image,KeyboardAvoidingView,Platform,SafeAreaView,StatusBar as NativeStatusBar,ScrollView,StyleSheet,Text,TextInput,TouchableOpacity,View} from 'react-native';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import {manipulateAsync,SaveFormat} from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {StatusBar} from 'expo-status-bar';
import LocalCollectionScreen from './src/LocalCollectionScreen';
import StewardshipScreen from './src/StewardshipScreen';
const {add,markSynced,pending}=require('./src/queue.cjs');
const STORAGE_KEY='dircsaf.field.queue.v1';
const SETTINGS_KEY='dircsaf.field.api.v1';
const CLIENT_KEY='dircsaf.field.client.v1';
function Button({title,onPress,disabled=false}){return <TouchableOpacity accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button,disabled&&{opacity:0.5}]}><Text style={styles.buttonText}>{title}</Text></TouchableOpacity>}
function Field({label,value,onChangeText,placeholder,autoCapitalize='sentences',secure=false,disabled=false}){return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput style={styles.input} value={value} onChangeText={onChangeText} placeholder={placeholder} autoCapitalize={autoCapitalize} secureTextEntry={secure} editable={!disabled} autoCorrect={!secure} /></View>}
export default function App(){
 const [scanning,setScanning]=useState(false);
 const [localMode,setLocalMode]=useState(true);
 const [legacyMode,setLegacyMode]=useState(false);
 const localScroll=React.useRef(null);
 const [cameraPermission,requestCameraPermission]=useCameraPermissions();
 const scanLock=React.useRef(false);
 async function startScan(){const p=cameraPermission?.granted?cameraPermission:await requestCameraPermission();if(!p.granted){Alert.alert('Camera permission required');return}scanLock.current=false;setScanning(true)}
 const [apiUrl,setApiUrl]=useState('');
 const [clientId,setClientId]=useState('');
 const [token,setToken]=useState('');
 const [objectId,setObjectId]=useState('');
 const [location,setLocation]=useState('');
 const [observer,setObserver]=useState('');
 const [evidence,setEvidence]=useState('');
 const [photo,setPhoto]=useState(null);
 const [condition,setCondition]=useState('unknown');
 const [notes,setNotes]=useState('');
 const [queue,setQueue]=useState([]);
 const [busy,setBusy]=useState(false);
 const [visionFinding,setVisionFinding]=useState(null);
 const [message,setMessage]=useState('Field observations are not identity confirmations.');
 useEffect(()=>{(async()=>{try{
   let id=await AsyncStorage.getItem(CLIENT_KEY);
   if(!id){id='device-'+Date.now()+'-'+Math.random().toString(36).slice(2);await AsyncStorage.setItem(CLIENT_KEY,id)}
   setClientId(id);
   const saved=await AsyncStorage.getItem(STORAGE_KEY);
   if(saved)setQueue(JSON.parse(saved));
   const url=await AsyncStorage.getItem(SETTINGS_KEY);
   if(url)setApiUrl(url);
 }catch(e){setMessage('Unable to load locally saved observations: '+e.message)}})()},[]);
 async function persist(next){await AsyncStorage.setItem(STORAGE_KEY,JSON.stringify(next));setQueue(next)}
 async function capture(){
   const permission=await ImagePicker.requestCameraPermissionsAsync();
   if(!permission.granted){Alert.alert('Camera permission required','Enable camera permission to capture collection photographs.');return}
   const result=await ImagePicker.launchCameraAsync({quality:0.7,allowsEditing:false});
   if(!result.canceled){
     try{
       const a=result.assets[0], resize=a.width>=a.height?{width:1000}:{height:1000};
       const processed=await manipulateAsync(a.uri,[{resize}],{compress:0.65,format:SaveFormat.JPEG});
       const dir=FileSystem.documentDirectory+'dircsaf-photos/';
       await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
       const destination=dir+Date.now()+'-'+Math.random().toString(36).slice(2)+'.jpg';
       await FileSystem.copyAsync({from:processed.uri,to:destination});
       setPhoto(destination);
     }catch(e){Alert.alert('Photo could not be saved',e.message)}
   }
 }
 async function save(){
   if(busy)return;
   setBusy(true);
   try{
     const localId='obs-'+Date.now()+'-'+Math.random().toString(36).slice(2);
     const next=add(queue,{local_id:localId,object_id:objectId.trim(),observed_location:location.trim(),
       observer:observer.trim(),evidence_ref:evidence.trim(),photo_uri:photo,condition,notes:notes.trim(),
       captured_at:new Date().toISOString()});
     await persist(next);setObjectId('');setLocation('');setEvidence('');setPhoto(null);setCondition('unknown');setNotes('');
     setMessage('Observation queued locally. Photo will be uploaded when synchronized.');
   }catch(e){Alert.alert('Cannot save observation',e.message)}finally{setBusy(false)}
 }
 async function analyzeInspection(item){
   if(busy)return;
   const pid=item.server_response?.photo_id;
   if(!pid){Alert.alert('Photograph required','Synchronize an inspection photograph first.');return}
   if(!/^https:\/\//i.test(apiUrl.trim())||!token.trim()){Alert.alert('Institutional sign in required');return}
   setBusy(true);setVisionFinding(null);
   try{const res=await fetch(apiUrl.trim().replace(/\/$/,'')+'/ai/vision/recognize',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({photo_id:pid})});
   const result=await res.json();if(!res.ok)throw Error(result.error||'Vision inference failed');setVisionFinding(result)}
   catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 async function sync(){
   if(busy)return;
   if(!clientId){Alert.alert('Device not ready','Wait for device initialization.');return}
   if(!apiUrl.trim()||!token.trim()){Alert.alert('API settings required','Enter the reachable HTTPS API URL and access token.');return}
   if(!/^https:\/\//i.test(apiUrl.trim())){Alert.alert('Invalid URL','Enter a full HTTPS URL.');return}
   setBusy(true);
   let current=queue;
   try{
     for(const item of pending(current)){
       let evidenceRef=item.evidence_ref,photoId=null;
       if(item.photo_uri){
         const image_base64=await FileSystem.readAsStringAsync(item.photo_uri,{encoding:FileSystem.EncodingType.Base64});
         if(image_base64.length>850000)throw Error('Photograph exceeds the upload limit');
         const upload=await fetch(apiUrl.trim().replace(/\/$/,'')+'/photos',{
           method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
           body:JSON.stringify({object_id:item.object_id,image_base64})});
         const receipt=await upload.json();
         if(!upload.ok)throw Error(receipt.error||'Photo upload failed');
         evidenceRef=evidenceRef+' | '+receipt.reference;photoId=receipt.id;
       }
       const response=await fetch(apiUrl.trim().replace(/\/$/,'')+'/observations/sync',{
         method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
         body:JSON.stringify({client_id:clientId,request_id:item.local_id,object_id:item.object_id,observed_location:item.observed_location,
           observer:item.observer,evidence_ref:evidenceRef,...(item.condition?{condition:item.condition,notes:item.notes||'',photo_id:photoId}:photoId?{condition:'unknown',notes:'',photo_id:photoId}:{})})});
       const result=await response.json();
       if(!response.ok)throw new Error(result.error||'HTTP '+response.status);
       current=markSynced(current,item.local_id,{...result,photo_id:photoId});
       await persist(current);
     }
     await AsyncStorage.setItem(SETTINGS_KEY,apiUrl);
     setMessage('Observations and attached photographs synchronized. Identity remains unverified.');
   }catch(e){setMessage('Synchronization stopped. Remaining observations stay queued: '+e.message)}
   finally{setBusy(false)}
 }
 if(localMode)return <SafeAreaView style={[styles.root,{backgroundColor:"#F6F5F0"},Platform.OS==="android"&&{paddingTop:NativeStatusBar.currentHeight||24,paddingBottom:24}]}><StatusBar style="dark"/><ScrollView ref={localScroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1}}>{legacyMode?<LocalCollectionScreen onClose={()=>setLegacyMode(false)}/>:<StewardshipScreen onNavigate={()=>localScroll.current?.scrollTo({y:0,animated:false})} onClose={()=>setLocalMode(false)} onLegacy={()=>setLegacyMode(true)}/>}</ScrollView></SafeAreaView>;
 if(scanning)return <SafeAreaView style={styles.root}><CameraView style={{flex:1}} barcodeScannerSettings={{barcodeTypes:['qr','code128','code39','ean13','ean8','upc_a','upc_e']}} onBarcodeScanned={({data})=>{if(scanLock.current)return;scanLock.current=true;setScanning(false);const value=String(data).trim();if(!/^[A-Za-z0-9._-]{1,128}$/.test(value)){Alert.alert('Unsupported label','Enter the collection identifier manually.');return}setObjectId(value);setMessage('Label captured. Confirm the object against the collection record.')}}/><Button title="Cancel scanning" onPress={()=>setScanning(false)}/></SafeAreaView>;
 return <SafeAreaView style={styles.root}><StatusBar style="light"/><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
   <View style={styles.header}><Text style={styles.heading}>DIR-CSAF</Text><Text style={styles.subtitle}>COLLECTIONS STEWARDSHIP</Text><Text style={styles.headerSmall}>Field inspections</Text></View>
   <View style={styles.queueItem}><Text style={styles.queueTitle}>Inspection workspace</Text><Text>{pending(queue).length} pending · {queue.length} total observations</Text></View><Text style={styles.notice}>{message}</Text>
   <Button title="My local collection" onPress={()=>setLocalMode(true)} disabled={busy}/>
   <Text style={styles.section}>Record physical observation</Text>
   <Button title="Scan collection label" onPress={startScan} disabled={busy}/>
   <Field label="Collection object ID" value={objectId} onChangeText={setObjectId} autoCapitalize="characters" placeholder="e.g. OBJ-001"/>
   <Field label="Observed location" value={location} onChangeText={setLocation} placeholder="e.g. Storage Room B"/>
   <Field label="Observer" value={observer} onChangeText={setObserver} placeholder="Staff name or identifier"/>
   <Field label="Evidence reference" value={evidence} onChangeText={setEvidence} placeholder="Independent field note or identifier"/>
   <Text style={styles.section}>Observed condition</Text><View style={{flexDirection:"row",flexWrap:"wrap",marginHorizontal:16,gap:6}}>{["unknown","good","fair","poor","critical"].map(c=><TouchableOpacity key={c} onPress={()=>setCondition(c)} style={{padding:10,borderRadius:5,borderWidth:1,borderColor:"#78936e",backgroundColor:c===condition?"#345b47":"white"}}><Text style={{color:c===condition?"white":"#233d32"}}>{c}</Text></TouchableOpacity>)}</View>
   <Field label="Inspection notes" value={notes} onChangeText={setNotes} placeholder="Describe observed changes or handling concerns"/>
   <Button title="Capture photograph" onPress={capture} disabled={busy}/>
   {photo&&<View><Image source={{uri:photo}} style={styles.preview}/><Text style={styles.hint}>Photograph saved to app storage. It will upload over HTTPS during synchronization.</Text></View>}
   <Button title="Save observation offline" onPress={save} disabled={busy}/>
   <Text style={styles.section}>Synchronization</Text>
   <Field label="API base URL (reachable from this device)" value={apiUrl} onChangeText={setApiUrl} placeholder="https://your-development-api.example" autoCapitalize="none"/>
   <Field label="Access token (not stored)" value={token} onChangeText={setToken} placeholder="Enter session token" autoCapitalize="none" secure={true}/>
   <Text style={styles.hint}>Use an individually provisioned credential and an HTTPS deployment. Local data is not encrypted by this app; use managed devices and fictional records until security review.</Text>
   <Button title={busy?'Synchronizing...':'Synchronize queued observations'} onPress={sync} disabled={busy}/>
   {visionFinding&&<View style={styles.queueItem}><Text style={styles.queueTitle}>AI identification review</Text><Text>{visionFinding.status.replaceAll("_"," ")}</Text>{visionFinding.candidates.map(c=><Text key={c.object_id}>{c.object_id} · {c.similarity.toFixed(3)}</Text>)}<Text style={styles.hint}>Finding {visionFinding.finding_id}. Candidate ranking requires independent evidence.</Text></View>}
   <Text style={styles.section}>Local observation queue</Text>
   <Text style={styles.hint}>{pending(queue).length} pending of {queue.length} locally saved observations</Text>
   {queue.slice().reverse().map(item=><View key={item.local_id} style={styles.queueItem}><Text style={styles.queueTitle}>{item.object_id} | {item.observed_location}</Text><Text>{item.sync_status==='synced'?'Synchronized':'Pending sync'}</Text><Text style={styles.hint}>Photo: {item.photo_uri?'stored locally':'none'}</Text>{item.server_response?.photo_id&&<Button title="Analyze artifact with AI" onPress={()=>analyzeInspection(item)} disabled={busy}/>}</View>)}
 </ScrollView></SafeAreaView>
}
const styles=StyleSheet.create({
 root:{flex:1,backgroundColor:'#f4f2ed'},content:{paddingBottom:36},header:{backgroundColor:'#345b47',padding:24},
 heading:{color:'white',fontSize:28,fontWeight:'bold'},subtitle:{color:'#e2edfa',fontSize:12,marginTop:6},headerSmall:{color:'white',fontSize:16,marginTop:14},
 notice:{margin:16,padding:14,backgroundColor:'#fff4d9',color:'#60471e',borderRadius:10},
 section:{fontSize:18,fontWeight:'bold',color:'#233d32',marginHorizontal:16,marginTop:20,marginBottom:8},
 field:{marginHorizontal:16,marginTop:10},label:{color:'#31485e',fontSize:13,marginBottom:5},
 input:{borderWidth:1,borderColor:'#c8d0c3',backgroundColor:'white',borderRadius:8,padding:12,fontSize:16},
 button:{marginHorizontal:16,marginTop:14,backgroundColor:'#345b47',borderRadius:9,padding:14,alignItems:'center'},
 buttonText:{color:'white',fontWeight:'600'},preview:{height:170,margin:16,borderRadius:8},hint:{marginHorizontal:16,color:'#627487',fontSize:12,marginTop:6},
 queueItem:{marginHorizontal:16,marginTop:8,padding:12,backgroundColor:'white',borderRadius:9,borderWidth:1,borderColor:'#e0e8f0'},
 queueTitle:{fontWeight:'600',color:'#233d32'}
});
