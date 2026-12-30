import { Bell, Calculator, CalendarClock, FileText, HandCoins, MessageCircle, ReceiptText } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { date, tr, ugx } from "../i18n";
import { api } from "../lib/api";
import { useLoad } from "../lib/load";
import { useNav } from "../nav";
import { useKuula } from "../state";
import { C, type Tone } from "../theme";
import type { KycStatus, NetworkOverview } from "../types";
import { Badge, Button, Card, ErrorBox, Logo, Row, Screen, Section, T, s } from "../ui";

type Action = { heading: string; detail: string; label: string; go: () => void; tone: Tone; badge: string };

export function Home() {
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const { user, unread, setUnread } = useKuula();
  const { data, error, loading, refreshing, refresh } = useLoad(async () => {
    const [overview, kyc, notices] = await Promise.all([api.overview(), api.kycStatus().catch((): KycStatus | null => null), api.notices().catch(() => null)]);
    if (notices) setUnread(notices.filter((n) => !n.isRead).length);
    return { overview, kyc };
  });
  const overview = data?.overview;
  const payment = overview?.nextPayment && overview.nextPayment.amount > 0 ? overview.nextPayment : null;
  const overdue = !!payment && new Date(payment.dueDate).getTime() < Date.now();
  const hour = new Date().getHours();
  const action = overview ? nextAction(overview, data?.kyc ?? null, overdue, nav) : null;
  const firstName = user?.fullName.trim().split(/\s+/)[0] ?? "";
  return <View style={{ flex: 1, backgroundColor: C.bg }}>
    <View style={{ backgroundColor: C.navy, paddingTop: insets.top + 10, paddingHorizontal: 18, paddingBottom: 14 }}>
      <View style={s.between}>
        <Logo light size={28} />
        <Pressable onPress={() => nav.navigate("Notifications")} accessibilityRole="button" accessibilityLabel={unread ? tr("Notifications, {{count}} unread", { count: unread }) : tr("Notifications")} hitSlop={6}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,.13)", alignItems: "center", justifyContent: "center" }}>
          <Bell size={21} color="#fff" />
          {unread > 0 && <View style={{ position: "absolute", top: 4, right: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.gold, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}><T raw style={{ fontSize: 11, lineHeight: 14, fontWeight: "800" }}>{unread > 9 ? "9+" : String(unread)}</T></View>}
        </Pressable>
      </View>
    </View>
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <View><T color={C.muted}>{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}</T><T k="title" raw>{firstName}</T></View>
      <ErrorBox onRetry={refresh}>{error}</ErrorBox>
      <Card style={{ backgroundColor: C.navy, borderColor: C.navy, padding: 20, gap: 14 }}>
        {action ? <>
          <Badge title={action.badge} tone={action.tone} />
          <View style={{ gap: 6 }}><T k="title" color="#fff" style={{ fontSize: 23, lineHeight: 29 }}>{action.heading}</T><T color="#D5E4F3">{action.detail}</T></View>
          {payment && <View><T k="small" color="#BBD0E5" values={{ date: date(payment.dueDate) }}>{overdue ? "Overdue since {{date}}" : "Next payment, due {{date}}"}</T><T k="money" color="#fff" raw>{ugx(payment.amount)}</T></View>}
          <Button kind="light" title={action.label} onPress={action.go} />
        </> : <T color="#fff">{loading ? "Checking your latest information…" : "Pull down to try again."}</T>}
      </Card>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {([
          { title: "Apply for a loan", icon: HandCoins, go: () => nav.navigate("Apply") },
          { title: "My loans", icon: FileText, go: () => nav.navigate("Tabs", { screen: "Borrow" }) },
          { title: "Make a payment", icon: CalendarClock, go: () => nav.navigate("Pay") },
          { title: "Loan calculator", icon: Calculator, go: () => nav.navigate("Calculator") },
          { title: "Transactions", icon: ReceiptText, go: () => nav.navigate("Tabs", { screen: "Activity" }) },
          { title: "Chat with Kuula", icon: MessageCircle, go: () => nav.navigate("Chat") },
        ]).map(({ title, icon: Icon, go }) => <Card key={title} onPress={go} label={tr(title)} style={{ width: "48%", flexGrow: 1, gap: 12, padding: 15 }}>
          <View style={[s.icon, { backgroundColor: C.light }]}><Icon size={21} color={C.blue} /></View><T k="strong">{title}</T>
        </Card>)}
      </View>
      <Section title="Account overview"><Card style={{ gap: 0, paddingVertical: 6 }}>
        <Row label="Credit available" value={overview?.growthLine.status === "available" ? ugx(overview.growthLine.availableLimit) : tr("Not available")} />
        <Row label="Identity" translate value={user?.verified ? "Verified" : data?.kyc?.status === "pending" ? "Under review" : "Not verified yet"} />
        <Row label="Member since" last value={date(user?.memberSince, { month: "short", year: "numeric" })} />
      </Card><T k="small">Credit is subject to verification and eligibility.</T></Section>
    </Screen>
  </View>;
}

function nextAction(overview: NetworkOverview, kyc: KycStatus | null, overdue: boolean, nav: ReturnType<typeof useNav>): Action {
  const line = overview.growthLine.status;
  const loan = overview.activeFinancing;
  const loans = () => nav.navigate("Tabs", { screen: "Borrow" });
  if (overdue) return { badge: "Overdue", tone: "danger", heading: "Your repayment is overdue", detail: "Pay now, or contact Kuula support if you cannot pay the full amount today.", label: "Pay now", go: () => nav.navigate("Pay") };
  if (loan?.status === "offered") return { badge: "Offer ready", tone: "warn", heading: "Your loan offer is ready", detail: "Read the offer and accept it before it expires.", label: "Review offer", go: () => nav.navigate("Agreement", { loanId: loan.id }) };
  if (loan && ["pending", "resubmitted"].includes(loan.status)) return { badge: "Under review", tone: "info", heading: "Application under review", detail: "Kuula is reviewing your application. Follow each step in Track application.", label: "Track application", go: loans };
  if (loan && ["approved", "disbursing"].includes(loan.status)) return { badge: "Payout", tone: "info", heading: "Payout in progress", detail: "Your loan becomes active when the payment provider confirms the money was sent.", label: "View payout progress", go: () => nav.navigate("Agreement", { loanId: loan.id }) };
  if (loan && ["active", "overdue"].includes(loan.status) || line === "in_use") return { badge: "Active", tone: "success", heading: "Your business loan", detail: "See your balance, due date and payments.", label: "View loan details", go: () => nav.navigate("LoanDetail") };
  if (line === "identity_required") {
    if (kyc?.status === "pending" && kyc.method !== "smile-id") return { badge: "Under review", tone: "info", heading: "Identity under review", detail: "Kuula is reviewing your documents. There is nothing more to do for now.", label: "View verification", go: () => nav.navigate("Kyc") };
    return { badge: "Action needed", tone: "warn", heading: kyc?.status === "rejected" ? "New ID photos needed" : "Verify your identity", detail: "Complete your identity verification to continue.", label: "Verify identity", go: () => nav.navigate("Kyc") };
  }
  return { badge: "Ready", tone: "success", heading: "Apply for a business loan", detail: "Tell us about your business and how much you need. Kuula staff review every application.", label: "Apply for a loan", go: () => nav.navigate("Apply") };
}
