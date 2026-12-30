import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DefaultTheme, NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { FileText, House, Menu, ReceiptText, WifiOff } from "lucide-react-native";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ComponentType } from "react";
import { View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { tr, useLanguage } from "./src/i18n";
import { onPushOpened } from "./src/lib/push";
import type { Params } from "./src/nav";
import { Agreement } from "./src/screens/agreement";
import { Apply, Review } from "./src/screens/apply";
import { LockScreen, Login, Recover, SignUp, VerifyPhone, Welcome } from "./src/screens/auth";
import { Home } from "./src/screens/home";
import { Kyc } from "./src/screens/kyc";
import { Borrow, Calculator, LoanDetail, LoanStatus } from "./src/screens/loans";
import { Activity, Pay, Payment, Transaction } from "./src/screens/money";
import { About, Chat, DeleteAccount, Help, Language, More, NotificationSettings, Notifications, PersonalInfo, Privacy, Security, Terms } from "./src/screens/more";
import { KuulaProvider, useKuula } from "./src/state";
import { C } from "./src/theme";
import { Button, Empty, Loading } from "./src/ui";

void SplashScreen.preventAutoHideAsync();
const Stack = createNativeStackNavigator<Params>();
const Tab = createBottomTabNavigator();
const navigation = createNavigationContainerRef<Params>();
const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: C.blue, background: C.bg, card: C.white, text: C.ink, border: C.line } };

const TABS: Array<[string, string, ComponentType, typeof House]> = [["Home", "Home", Home, House], ["Borrow", "My loans", Borrow, FileText], ["Activity", "Transactions", Activity, ReceiptText], ["More", "Account", More, Menu]];
/** Tab names that would be cut short under the icon on a small phone. */
const SHORT: Record<string, Record<string, string>> = { lg: { "My loans": "Amabanja", Transactions: "Enkolagana" }, sw: { "My loans": "Mikopo" } };
function Tabs() {
  const code = useLanguage();
  const insets = useSafeAreaInsets();
  return <Tab.Navigator screenOptions={{ headerStyle: { backgroundColor: C.navy }, headerTintColor: "#fff", headerTitleStyle: { fontWeight: "700" }, tabBarActiveTintColor: C.blue, tabBarInactiveTintColor: C.muted, tabBarLabelStyle: { fontSize: 12, fontWeight: "600" }, tabBarHideOnKeyboard: true, tabBarStyle: { height: 60 + insets.bottom, paddingTop: 4 } }}>
    {TABS.map(([name, title, component, Icon]) => <Tab.Screen key={name} name={name} component={component} options={{ title: tr(title), tabBarLabel: SHORT[code]?.[title] ?? tr(title), headerShown: name !== "Home", tabBarIcon: ({ color }) => <Icon size={23} color={color} /> }} />)}
  </Tab.Navigator>;
}
const PAGES: Array<[keyof Params, string, ComponentType]> = [
  ["Kyc", "Identity Verification", Kyc], ["Apply", "Apply for a loan", Apply], ["Review", "Review Application", Review], ["Calculator", "Loan calculator", Calculator], ["LoanStatus", "Track application", LoanStatus],
  ["Agreement", "Loan offer and agreement", Agreement], ["LoanDetail", "Loan details", LoanDetail], ["Pay", "Make Repayment", Pay], ["Payment", "Repayment", Payment], ["Transaction", "Transaction Details", Transaction],
  ["Notifications", "Notifications", Notifications], ["PersonalInfo", "Personal Information", PersonalInfo], ["NotificationSettings", "Notification Settings", NotificationSettings], ["Security", "PIN and security", Security],
  ["Help", "Help and contacts", Help], ["Chat", "Kuula Support", Chat], ["About", "About Kuula", About], ["DeleteAccount", "Delete Account", DeleteAccount],
];
const SHARED: Array<[keyof Params, string, ComponentType]> = [["Language", "App Language", Language], ["Terms", "Terms of Service", Terms], ["Privacy", "Privacy Notice", Privacy]];
const ENTRY: Array<[keyof Params, ComponentType]> = [["Welcome", Welcome], ["Login", Login], ["SignUp", SignUp], ["VerifyPhone", VerifyPhone], ["Recover", Recover]];

function Root() {
  const { phase, locked, lock, retry, signOut } = useKuula();
  useLanguage();
  const waiting = phase === "starting";
  useEffect(() => { if (!waiting) void SplashScreen.hideAsync(); }, [waiting]);
  useEffect(() => (phase === "signedIn" ? onPushOpened(() => { if (navigation.isReady()) navigation.navigate("Notifications"); }) : undefined), [phase]);
  if (waiting) return <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center" }}><Loading /></View>;
  if (phase === "offline") return <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center" }}><Empty icon={WifiOff} title="Kuula can't connect" detail="Check your internet connection, then try again. You are still signed in."><Button title="Try again" onPress={retry} style={{ alignSelf: "stretch" }} /><Button title="Sign out" kind="plain" onPress={() => { void signOut(); }} /></Empty></View>;
  const signedIn = phase === "signedIn";
  const hidden = signedIn && locked && !!lock;
  return <View style={{ flex: 1 }}>
    <StatusBar style={signedIn || hidden ? "light" : "auto"} />
    <View style={{ flex: 1 }} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}>
      <NavigationContainer ref={navigation} theme={theme} documentTitle={{ enabled: false }}>
        <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: C.navy }, headerTintColor: "#fff", headerTitleStyle: { fontWeight: "700" }, headerBackButtonDisplayMode: "minimal" }}>
          {signedIn ? <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} /> : ENTRY.map(([name, component]) => <Stack.Screen key={name} name={name} component={component} options={{ headerShown: false }} />)}
          {signedIn && PAGES.map(([name, title, component]) => <Stack.Screen key={name} name={name} component={component} options={{ title: tr(title), gestureEnabled: name !== "Payment" }} />)}
          {SHARED.map(([name, title, component]) => <Stack.Screen key={name} name={name} component={component} navigationKey={signedIn ? "in" : "out"} options={{ title: tr(title) }} />)}
        </Stack.Navigator>
      </NavigationContainer>
    </View>
    {hidden && <LockScreen />}
  </View>;
}

export default function App() {
  return <SafeAreaProvider><KuulaProvider><Root /></KuulaProvider></SafeAreaProvider>;
}
