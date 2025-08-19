import React, { useEffect, useState, useMemo } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, Text, TextInput, Button, FlatList, TouchableOpacity, ActivityIndicator, Alert, Share } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000';
const Stack = createNativeStackNavigator();
const prefix = Linking.createURL('/');

// Notifications
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowAlert:true, shouldPlaySound:false, shouldSetBadge:false }) });
async function registerForPushAsync() {
  const { status: existing } = await Notifications.getPermissionsAsync();
  let status = existing;
  if (status !== 'granted') { const r = await Notifications.requestPermissionsAsync(); status = r.status; }
  if (status !== 'granted') { Alert.alert('Permission required','Enable notifications to get reminders.'); return null; }
  const token = await Notifications.getExpoPushTokenAsync();
  return token.data;
}
async function scheduleDailyReminder(hour=10, minute=0) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  await Notifications.scheduleNotificationAsync({ content:{ title:'Betless', body:'Claim your daily free pick 🎟️' }, trigger:{ hour, minute, repeats:true } });
}

// API helper
function useApi(userId) {
  return useMemo(() => ({
    async get(p){ const r = await fetch(`${API_URL}${p}`,{ headers:{ 'x-user-id': userId }}); return r.json(); },
    async post(p,b){ const r = await fetch(`${API_URL}${p}`,{ method:'POST', headers:{ 'Content-Type':'application/json','x-user-id': userId }, body: JSON.stringify(b||{}) }); return r.json(); }
  }),[userId]);
}

// Deep links
function useDeepLinks(navigation) {
  useEffect(()=>{
    const sub = Linking.addEventListener('url', ({ url })=>{
      const parsed = Linking.parse(url); const seg = parsed.path?.split('/')||[];
      if (seg[0]==='pool' && seg[1]) navigation.navigate('PoolDetail', { id: seg[1] });
      if (parsed.path==='legal/privacy') navigation.navigate('Privacy');
      if (parsed.path==='legal/terms') navigation.navigate('Terms');
    });
    (async()=>{
      const initial = await Linking.getInitialURL(); if (!initial) return;
      const parsed = Linking.parse(initial); const seg = parsed.path?.split('/')||[];
      if (seg[0]==='pool' && seg[1]) navigation.navigate('PoolDetail', { id: seg[1] });
      if (parsed.path==='legal/privacy') navigation.navigate('Privacy');
      if (parsed.path==='legal/terms') navigation.navigate('Terms');
    })();
    return ()=> sub.remove();
  },[navigation]);
}

// Wallet context & header
const WalletContext = React.createContext({ wallet:null, refresh:()=>{} });
function WalletProvider({ children, userId }) {
  const api = useApi(userId); const [wallet,setWallet]=useState(null);
  async function refresh(){ if (!userId) return; setWallet(await api.get('/wallet')); }
  useEffect(()=>{ if (userId) refresh(); },[userId]);
  useEffect(()=>{ const id=setInterval(refresh,60000); return ()=>clearInterval(id); },[userId]);
  return <WalletContext.Provider value={{ wallet, refresh }}>{children}</WalletContext.Provider>;
}
function GlobalHeader({ navigation, title }) {
  const { wallet } = React.useContext(WalletContext);
  return (
    <View style={{ paddingHorizontal:16, paddingVertical:10, borderBottomWidth:1, borderColor:'#ddd', backgroundColor:'#fff' }}>
      <View style={{ flexDirection:'row', justifyContent:'space-between', alignItems:'center' }}>
        <Text style={{ fontSize:20, fontWeight:'800' }}>{title||'Betless'}</Text>
        {wallet ? (<View style={{ flexDirection:'row', gap:12 }}><Text>🪙 {wallet.coins_balance}</Text><Text>🎟️ {wallet.pick_credits}</Text></View>) : <ActivityIndicator/>}
      </View>
    </View>
  );
}

// Screens
function SignupScreen({ navigation }) {
  const [email,setEmail]=useState(''); const [name,setName]=useState(''); const [loading,setLoading]=useState(false);
  async function signup(){
    if (!email || !name) return;
    setLoading(true);
    const res = await fetch(`${API_URL}/auth/signup`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email, display_name:name, age_confirmed:true }) });
    const data = await res.json(); setLoading(false);
    if (data.user_id) { await AsyncStorage.setItem('user_id', data.user_id); await AsyncStorage.setItem('display_name', name); navigation.replace('Home'); }
    else Alert.alert('Signup failed', JSON.stringify(data));
  }
  return (
    <View style={{ flex:1, padding:20, gap:12, justifyContent:'center' }}>
      <Text style={{ fontSize:28, fontWeight:'700' }}>Betless</Text>
      <Text>Entertainment-only sports picks. No real money.</Text>
      <TextInput placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize='none' keyboardType='email-address' style={{ borderWidth:1, padding:10, borderRadius:8 }} />
      <TextInput placeholder="Display name" value={name} onChangeText={setName} style={{ borderWidth:1, padding:10, borderRadius:8 }} />
      <Button title={loading?'Creating...':'Create account'} onPress={signup} />
    </View>
  );
}

function HomeScreen({ navigation }) {
  const [userId,setUserId]=useState(null); const [claimMsg,setClaimMsg]=useState(''); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useDeepLinks(navigation);
  if (!userId) return <ActivityIndicator style={{ flex:1 }} />;
  async function claim(){ const r = await api.post('/daily/claim'); setClaimMsg(r.error? r.error : (r.claimed?'Claimed daily pick!': (r.message||'Already claimed'))); }
  async function watchAd(){ const token=Math.random().toString(36).slice(2); const r = await api.post('/ads/reward',{ ssv_token:token, reward_type:'pick_credit' }); if (r.error) Alert.alert('Ad reward', r.error); }
  async function enablePush(){
    const token = await registerForPushAsync(); if (token){ await api.post('/push/register', { token, platform:'expo' }); await scheduleDailyReminder(10,0); Alert.alert('Notifications','Enabled with daily reminder'); }
  }
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Betless" />
      <View style={{ padding:16 }}>
        <Button title="Claim daily free pick" onPress={claim} />
        {claimMsg? <Text style={{ marginTop:8 }}>{claimMsg}</Text>: null}
        <View style={{ height:12 }} />
        <Button title="Watch ad for extra pick" onPress={watchAd} />
        <View style={{ height:12 }} />
        <Button title="Enable notifications" onPress={enablePush} />
        <View style={{ height:16 }} />
        <Button title="Browse NBA Games" onPress={()=>navigation.navigate('Games',{ league:'NBA' })} />
        <View style={{ height:8 }} />
        <Button title="Browse NFL Games" onPress={()=>navigation.navigate('Games',{ league:'NFL' })} />
        <View style={{ height:16 }} />
        <Button title="Leaderboards" onPress={()=>navigation.navigate('Leaderboards')} />
        <View style={{ height:8 }} />
        <Button title="My Bets" onPress={()=>navigation.navigate('Bets')} />
        <View style={{ height:8 }} />
        <Button title="Settings" onPress={()=>navigation.navigate('Settings')} />
      </View>
    </View>
  );
}

function GamesScreen({ route, navigation }) {
  const { league } = route.params; const [userId,setUserId]=useState(null); const [games,setGames]=useState([]); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (!userId) return; let mounted=true; async function load(){ setGames(await api.get(`/games?league=${league}&date=${new Date().toISOString().slice(0,10)}`)); } load(); const t=setInterval(load,30000); return ()=>{ mounted=false; clearInterval(t); }; },[userId]);
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title={`${league} — Today`} />
      <View style={{ padding:16 }}>
        <FlatList data={games} keyExtractor={g=>g.id}
          renderItem={({item})=> (
            <TouchableOpacity onPress={()=>navigation.navigate('GameDetail',{ id:item.id })} style={{ padding:12, borderWidth:1, borderRadius:8, marginTop:8 }}>
              <Text>{item.away_team} @ {item.home_team}</Text>
              <Text>{new Date(item.start_time).toLocaleString()} • {item.status?.toUpperCase()}</Text>
              {item.status!=='scheduled' ? <Text>Score: {item.away_score}-{item.home_score}</Text> : null}
            </TouchableOpacity>
          )}
        />
      </View>
    </View>
  );
}

function GameDetailScreen({ route, navigation }) {
  const { id } = route.params; const [userId,setUserId]=useState(null); const [game,setGame]=useState(null); const [stake,setStake]=useState('100'); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (!userId) return; let mounted=true; async function load(){ const r = await api.get(`/games/${id}`); if (mounted) setGame(r); } load(); const t=setInterval(load,30000); return ()=>{ mounted=false; clearInterval(t); }; },[userId]);
  async function place(market, selection){ const r = await api.post('/bets',{ game_id:id, market, selection, stake_coins: parseInt(stake||'0',10) }); if (r.error) Alert.alert('Bet failed', r.error); else Alert.alert('Bet placed', `Potential payout: ${r.potential_payout}`); }
  if (!game) return <ActivityIndicator style={{ flex:1 }} />;
  const ml = game.lines.find(l=>l.market==='moneyline'); const sp = game.lines.find(l=>l.market==='spread'); const tot = game.lines.find(l=>l.market==='total');
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Game" />
      <View style={{ padding:16 }}>
        <Text style={{ fontSize:18, fontWeight:'700' }}>{game.away_team} @ {game.home_team}</Text>
        <Text>{new Date(game.start_time).toLocaleString()} • {game.status?.toUpperCase()}</Text>
        {game.status!=='scheduled' ? <Text>Score: {game.away_score}-{game.home_score}</Text> : null}
        <View style={{ height:8 }} />
        <Text>Stake (coins)</Text>
        <TextInput value={stake} onChangeText={setStake} keyboardType='numeric' style={{ borderWidth:1, padding:8, borderRadius:8, marginBottom:12 }} />
        <Text style={{ fontWeight:'700' }}>Moneyline</Text>
        <View style={{ flexDirection:'row', gap:8, marginVertical:6 }}>
          <Button title={`${game.home_team} x${ml?.multiplier_home ?? '-'}`} onPress={()=>place('moneyline','home')} />
          <Button title={`${game.away_team} x${ml?.multiplier_away ?? '-'}`} onPress={()=>place('moneyline','away')} />
        </View>
        <Text style={{ fontWeight:'700' }}>Spread {sp ? `(H ${sp.home_line}, A ${sp.away_line})` : ''}</Text>
        <View style={{ flexDirection:'row', gap:8, marginVertical:6 }}>
          <Button title={`Home x${sp?.multiplier_home ?? '-'}`} onPress={()=>place('spread','home')} />
          <Button title={`Away x${sp?.multiplier_away ?? '-'}`} onPress={()=>place('spread','away')} />
        </View>
        <Text style={{ fontWeight:'700' }}>Total {tot ? `(${tot.total})` : ''}</Text>
        <View style={{ flexDirection:'row', gap:8, marginVertical:6 }}>
          <Button title={`Over x${tot?.multiplier_home ?? '-'}`} onPress={()=>place('total','over')} />
          <Button title={`Under x${tot?.multiplier_away ?? '-'}`} onPress={()=>place('total','under')} />
        </View>
        <View style={{ height:12 }} />
        <Button title="Comments" onPress={()=>navigation.navigate('Comments',{ entity_type:'game', entity_id: game.id })} />
      </View>
    </View>
  );
}

function LeaderboardsScreen({ navigation }) {
  const [userId,setUserId]=useState(null); const [rows,setRows]=useState([]); const [period,setPeriod]=useState('daily'); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (userId) (async()=> setRows(await api.get(`/leaderboards?period=${period}`)))(); },[userId,period]);
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Leaderboards" />
      <View style={{ padding:16 }}>
        <View style={{ flexDirection:'row', gap:8, marginBottom:8 }}>
          <Button title="Daily" onPress={()=>setPeriod('daily')} />
          <Button title="Weekly" onPress={()=>setPeriod('weekly')} />
          <Button title="Season" onPress={()=>setPeriod('season')} />
        </View>
        <FlatList data={rows} keyExtractor={(_,i)=>String(i)}
          renderItem={({item})=> (
            <View style={{ flexDirection:'row', justifyContent:'space-between', paddingVertical:8, borderBottomWidth:1 }}>
              <Text>#{item.rank} {item.display_name}</Text><Text>{item.score} coins</Text>
            </View>
          )}
        />
      </View>
    </View>
  );
}

function CommentsScreen({ route, navigation }) {
  const { entity_type, entity_id } = route.params; const [userId,setUserId]=useState(null); const [rows,setRows]=useState([]); const [text,setText]=useState(''); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (userId) refresh(); },[userId]);
  async function refresh(){ setRows(await api.get(`/comments?entity_type=${entity_type}&entity_id=${entity_id}`)); }
  async function post(){ if (!text.trim()) return; const r = await api.post('/comments',{ entity_type, entity_id, body: text.trim() }); setText(''); refresh(); }
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Comments" />
      <View style={{ padding:16 }}>
        <FlatList data={rows} keyExtractor={r=>r.id}
          renderItem={({item})=> (<View style={{ paddingVertical:8, borderBottomWidth:1 }}><Text style={{ fontWeight:'700' }}>{item.display_name}</Text><Text>{item.body}</Text></View>)}
        />
        <View style={{ flexDirection:'row', gap:8, marginTop:8 }}>
          <TextInput placeholder="Write a comment..." value={text} onChangeText={setText} style={{ flex:1, borderWidth:1, padding:8, borderRadius:8 }} />
          <Button title="Send" onPress={post} />
        </View>
      </View>
    </View>
  );
}

function PoolListScreen({ navigation }) {
  const [userId,setUserId]=useState(null); const [league,setLeague]=useState('NBA'); const [pools,setPools]=useState([]); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (userId) refresh(); },[userId, league]);
  async function refresh(){ setPools(await api.get(`/pools?league=${league}`)); }
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title={`Pools — ${league}`} />
      <View style={{ padding:16 }}>
        <View style={{ flexDirection:'row', gap:8, marginVertical:8 }}>
          <Button title="NBA" onPress={()=>setLeague('NBA')} />
          <Button title="NFL" onPress={()=>setLeague('NFL')} />
          <Button title="Create" onPress={()=>navigation.navigate('CreatePool', { league })} />
        </View>
        <FlatList data={pools} keyExtractor={p=>p.id}
          renderItem={({item})=> (
            <TouchableOpacity onPress={()=>navigation.navigate('PoolDetail',{ id:item.id })} style={{ padding:12, borderWidth:1, borderRadius:8, marginTop:8 }}>
              <Text style={{ fontWeight:'700' }}>{item.name}</Text>
              <Text>{item.league} • entry {item.entry_coins} • {item.entrants}/{item.cap}</Text>
              <Text>Starts: {new Date(item.starts_at).toLocaleString()}</Text>
            </TouchableOpacity>
          )}
        />
      </View>
    </View>
  );
}

function CreatePoolScreen({ route, navigation }) {
  const { league } = route.params; const [userId,setUserId]=useState(null);
  const [name,setName]=useState('Friends Pool'); const [entry,setEntry]=useState('100'); const [cap,setCap]=useState('10');
  const [start,setStart]=useState(new Date(Date.now()+3600000).toISOString()); const [end,setEnd]=useState(new Date(Date.now()+4*3600000).toISOString());
  const api = useApi(userId); useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  async function createPool(){ const r = await api.post('/pools',{ name, league, entry_coins:parseInt(entry||'0',10), cap:parseInt(cap||'0',10), starts_at:start, ends_at:end }); if (r.pool_id) navigation.replace('PoolDetail',{ id:r.pool_id }); else Alert.alert('Failed', r.error || 'Unknown error'); }
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Create Pool" />
      <View style={{ padding:16 }}>
        <Text style={{ fontSize:18, fontWeight:'700' }}>Create Pool ({league})</Text>
        <TextInput placeholder="Name" value={name} onChangeText={setName} style={{ borderWidth:1, padding:8, borderRadius:8, marginVertical:8 }} />
        <TextInput placeholder="Entry coins" value={entry} onChangeText={setEntry} keyboardType='numeric' style={{ borderWidth:1, padding:8, borderRadius:8, marginVertical:8 }} />
        <TextInput placeholder="Cap" value={cap} onChangeText={setCap} keyboardType='numeric' style={{ borderWidth:1, padding:8, borderRadius:8, marginVertical:8 }} />
        <Text>Start ISO</Text><TextInput value={start} onChangeText={setStart} style={{ borderWidth:1, padding:8, borderRadius:8, marginVertical:8 }} />
        <Text>End ISO</Text><TextInput value={end} onChangeText={setEnd} style={{ borderWidth:1, padding:8, borderRadius:8, marginVertical:8 }} />
        <Button title="Create" onPress={createPool} />
      </View>
    </View>
  );
}

function PoolDetailScreen({ route, navigation }) {
  const { id } = route.params; const [userId,setUserId]=useState(null); const [pool,setPool]=useState(null); const [bets,setBets]=useState([]); const [selectedBet,setSelectedBet]=useState(null); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (userId) refresh(); },[userId]);
  async function refresh(){ const p = await api.get(`/pools/${id}`); setPool(p); if (p.league){ const my = await api.get(`/bets?status=pending&league=${p.league}`); setBets(my); } }
  async function join(){ if (!selectedBet) return Alert.alert('Choose a bet to attach'); const r = await api.post(`/pools/${id}/join`, { bet_id: selectedBet.id }); if (r.error) Alert.alert('Join failed', r.error); refresh(); }
  async function closePool(){ const r = await api.post(`/pools/${id}/close`, {}); if (r.error) Alert.alert('Close failed', r.error); else Alert.alert('Closed', JSON.stringify(r)); refresh(); }
  if (!pool) return <ActivityIndicator style={{ flex:1 }} />;
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Pool" />
      <View style={{ padding:16 }}>
        <Text style={{ fontSize:18, fontWeight:'700' }}>{pool.name} — {pool.league}</Text>
        <Text>Entry {pool.entry_coins} • Cap {pool.cap}</Text>
        <Text>Starts {new Date(pool.starts_at).toLocaleString()}</Text>
        <Text>Ends {new Date(pool.ends_at).toLocaleString()}</Text>
        <View style={{ flexDirection:'row', gap:8, marginVertical:8 }}>
          <Button title="Share invite" onPress={async ()=>{ const url=`betless://pool/${id}`; try{ await Share.share({ message:`Join my Betless pool: ${url}` }); }catch(e){} }} />
          <Button title="Copy link" onPress={async ()=>{ const url=`betless://pool/${id}`; Alert.alert('Invite link', url); }} />
        </View>
        <View style={{ height:8 }} />
        <Text style={{ fontWeight:'700' }}>Entrants</Text>
        <FlatList data={pool.entries||[]} keyExtractor={(e)=>e.user_id}
          renderItem={({item})=> (<View style={{ paddingVertical:6, borderBottomWidth:1 }}><Text>{item.display_name} — {item.market} {item.selection} ({item.status})</Text></View>)}
        />
        <View style={{ height:8 }} />
        <Text style={{ fontWeight:'700' }}>Join with a pending bet</Text>
        <FlatList data={bets} keyExtractor={(b)=>b.id}
          renderItem={({item})=> (
            <TouchableOpacity onPress={()=>setSelectedBet(item)} style={{ padding:8, borderWidth:1, borderRadius:8, marginTop:6, backgroundColor: selectedBet?.id===item.id ? '#eee' : '#fff' }}>
              <Text>{item.league} {item.away_team}@{item.home_team} • {item.market} {item.selection} • stake {item.stake_coins}</Text>
            </TouchableOpacity>
          )}
        />
        <View style={{ height:8 }} />
        <Button title="Join Pool" onPress={join} />
        <View style={{ height:8 }} />
        <Button title="Close & Payout (owner)" onPress={closePool} />
      </View>
    </View>
  );
}

function BetsScreen({ navigation }) {
  const [userId,setUserId]=useState(null); const [rows,setRows]=useState([]); const [filter,setFilter]=useState('all'); const api = useApi(userId);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  useEffect(()=>{ if (userId) load(); },[userId,filter]);
  async function load(){ const q = filter==='all' ? '' : `?status=${filter}`; setRows(await api.get(`/bets${q}`)); }
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="My Bets" />
      <View style={{ padding:16 }}>
        <View style={{ flexDirection:'row', gap:8, marginBottom:8 }}>
          <Button title="All" onPress={()=>setFilter('all')} />
          <Button title="Pending" onPress={()=>setFilter('pending')} />
          <Button title="Won" onPress={()=>setFilter('win')} />
          <Button title="Lost" onPress={()=>setFilter('loss')} />
        </View>
        <FlatList data={rows} keyExtractor={(b)=>b.id}
          renderItem={({item})=> (
            <View style={{ padding:10, borderWidth:1, borderRadius:8, marginBottom:8 }}>
              <Text>{item.league} {item.away_team}@{item.home_team}</Text>
              <Text>{item.market} {item.selection} • stake {item.stake_coins} • potential {item.potential_payout}</Text>
              <Text>Status: {item.status}</Text>
              <Text>Placed: {new Date(item.placed_at).toLocaleString()}</Text>
            </View>
          )}
        />
      </View>
    </View>
  );
}

function SettingsScreen({ navigation }) {
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Settings" />
      <View style={{ padding:16 }}>
        <Button title="Privacy Policy" onPress={()=>navigation.navigate('Privacy')} />
        <View style={{ height:8 }} />
        <Button title="Terms of Use" onPress={()=>navigation.navigate('Terms')} />
      </View>
    </View>
  );
}
function PrivacyScreen({ navigation }) {
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Privacy Policy" />
      <View style={{ padding:16, gap:10 }}>
        <Text>Betless respects your privacy. We collect minimal data to run the app (account, gameplay, device for fraud prevention).</Text>
        <Text>No real-money transactions occur. Analytics may include anonymous usage metrics.</Text>
        <Text>Contact support to request data deletion.</Text>
      </View>
    </View>
  );
}
function TermsScreen({ navigation }) {
  return (
    <View style={{ flex:1 }}>
      <GlobalHeader navigation={navigation} title="Terms of Use" />
      <View style={{ padding:16, gap:10 }}>
        <Text>Betless is for entertainment only. No real-money wagering. 18+ only.</Text>
        <Text>Coins and pick credits have no cash value.</Text>
        <Text>UGC must follow community guidelines; violations may result in removal or bans.</Text>
      </View>
    </View>
  );
}

export default function App() {
  const linking = { prefixes: ['betless://', prefix, 'https://betless.app'], config: { screens: { PoolDetail:'pool/:id', Privacy:'legal/privacy', Terms:'legal/terms' } } };
  const [userId,setUserId]=useState(null);
  useEffect(()=>{ AsyncStorage.getItem('user_id').then(setUserId); },[]);
  return (
    <NavigationContainer linking={linking}>
      <WalletProvider userId={userId}>
        <Stack.Navigator screenOptions={{ headerShown:false }}>
          {!userId ? (
            <Stack.Screen name="Signup" component={SignupScreen} options={{ title:'Welcome' }} />
          ) : (
            <>
              <Stack.Screen name="Home" component={HomeScreen} />
              <Stack.Screen name="Games" component={GamesScreen} />
              <Stack.Screen name="GameDetail" component={GameDetailScreen} />
              <Stack.Screen name="Leaderboards" component={LeaderboardsScreen} />
              <Stack.Screen name="Comments" component={CommentsScreen} />
              <Stack.Screen name="Pools" component={PoolListScreen} />
              <Stack.Screen name="CreatePool" component={CreatePoolScreen} />
              <Stack.Screen name="PoolDetail" component={PoolDetailScreen} />
              <Stack.Screen name="Bets" component={BetsScreen} />
              <Stack.Screen name="Settings" component={SettingsScreen} />
              <Stack.Screen name="Privacy" component={PrivacyScreen} />
              <Stack.Screen name="Terms" component={TermsScreen} />
            </>
          )}
        </Stack.Navigator>
      </WalletProvider>
    </NavigationContainer>
  );
}
