import { useNavigation, useRoute } from "@react-navigation/native";
import { useMemo } from "react";

/** Every screen and what it can be opened with. */
export type Params = {
  Welcome: undefined; Login: undefined; Recover: undefined; SignUp: undefined; VerifyPhone: undefined;
  Tabs: undefined | { screen: "Home" | "Borrow" | "Activity" | "More" };
  Kyc: undefined; Apply: undefined | { amount: number; termDays: number; purpose: string }; Review: undefined; Calculator: undefined;
  LoanStatus: { loanId: string }; Agreement: { loanId: string }; LoanDetail: { loanId?: string } | undefined; Pay: undefined;
  Payment: { amount: number; loanCredit: number; customerFee: number; reference: string; startedAt: string };
  Transaction: { id: string }; Notifications: undefined; PersonalInfo: undefined; NotificationSettings: undefined; Security: undefined;
  Help: undefined; Chat: undefined; About: undefined; DeleteAccount: undefined; Language: undefined; Terms: undefined; Privacy: undefined;
};
interface Nav {
  navigate<K extends keyof Params>(...args: undefined extends Params[K] ? [K, Params[K]?] : [K, Params[K]]): void;
  replace<K extends keyof Params>(...args: undefined extends Params[K] ? [K, Params[K]?] : [K, Params[K]]): void;
  goBack(): void; popToTop(): void;
  setOptions(options: object): void;
  addListener(event: "focus" | "blur", listener: () => void): () => void;
}
/** Going to a screen that is already open returns to it, so Back never walks through copies. */
export function useNav(): Nav {
  const navigation = useNavigation();
  return useMemo(() => {
    const nav = navigation as unknown as { navigate(name: string, params?: object, options?: { pop: boolean }): void } & Nav;
    return { ...nav, navigate: (name: string, params?: object) => nav.navigate(name, params, { pop: true }) } as unknown as Nav;
  }, [navigation]);
}
export const useParams = <K extends keyof Params>() => useRoute().params as Params[K];
