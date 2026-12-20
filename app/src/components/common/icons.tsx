import type { ComponentProps } from 'react';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  Activity01Icon,
  Add01Icon,
  Alert02Icon,
  AlertCircleIcon,
  Analytics01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowUp01Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  Award01Icon,
  Building03Icon,
  Calendar03Icon,
  CallIcon,
  ChampionIcon,
  ChartIncreaseIcon,
  CheckmarkCircle02Icon,
  ClipboardIcon,
  Clock01Icon,
  Clock04Icon,
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudUploadIcon,
  Coins01Icon,
  Compass01Icon,
  ComputerIcon,
  CookieIcon,
  CopyrightIcon,
  CricketBatIcon,
  CrownIcon,
  CustomerSupportIcon,
  DashboardSquare01Icon,
  Delete02Icon,
  File02Icon,
  FileValidationIcon,
  FireIcon,
  Flag02Icon,
  FlashIcon,
  FloppyDiskIcon,
  Globe02Icon,
  GridViewIcon,
  Home01Icon,
  Image01Icon,
  InformationCircleIcon,
  JusticeScale01Icon,
  Key01Icon,
  Link01Icon,
  LinkSquare02Icon,
  LiveStreaming02Icon,
  Loading03Icon,
  Location01Icon,
  LockIcon,
  Logout01Icon,
  Mail01Icon,
  Megaphone01Icon,
  Menu01Icon,
  Menu02Icon,
  News01Icon,
  PencilEdit02Icon,
  PlayIcon,
  RainIcon,
  RankingIcon,
  RefreshIcon,
  RotateLeft01Icon,
  Sad01Icon,
  Search01Icon,
  SecurityCheckIcon,
  SentIcon,
  Settings02Icon,
  Share08Icon,
  Shield01Icon,
  ShieldEnergyIcon,
  SlidersHorizontalIcon,
  SmartPhone01Icon,
  SparklesIcon,
  Sun03Icon,
  SunCloud02Icon,
  Target02Icon,
  Tick02Icon,
  UserGroupIcon,
  UserIcon,
  Video01Icon,
  ViewIcon,
  ViewOffIcon,
  Cancel01Icon,
} from '@hugeicons/core-free-icons';

export type AppIconProps = Omit<ComponentProps<typeof HugeiconsIcon>, 'icon'>;

function createHugeIcon(iconData: IconSvgElement, defaultStroke = 1.8) {
  function IconComponent({ size = 20, strokeWidth = defaultStroke, ...rest }: AppIconProps) {
    return (
      <HugeiconsIcon
        icon={iconData}
        size={size}
        strokeWidth={strokeWidth}
        {...rest}
      />
    );
  }
  return IconComponent;
}

export const Activity = createHugeIcon(Activity01Icon);
export const AlertCircle = createHugeIcon(AlertCircleIcon);
export const AlertTriangle = createHugeIcon(Alert02Icon);
export const ArrowLeft = createHugeIcon(ArrowLeft02Icon, 2);
export const ArrowRight = createHugeIcon(ArrowRight02Icon, 2);
export const ArrowUp = createHugeIcon(ArrowUp02Icon, 2);
export const ArrowUpRight = createHugeIcon(ArrowUpRight01Icon, 2);
export const Award = createHugeIcon(Award01Icon);
export const BarChart3 = createHugeIcon(Analytics01Icon);
export const Building2 = createHugeIcon(Building03Icon);
export const Calendar = createHugeIcon(Calendar03Icon);
export const Check = createHugeIcon(Tick02Icon, 2.2);
export const CheckCircle2 = createHugeIcon(CheckmarkCircle02Icon);
export const ChevronDown = createHugeIcon(ArrowDown01Icon, 2);
export const ChevronLeft = createHugeIcon(ArrowLeft01Icon, 2);
export const ChevronRight = createHugeIcon(ArrowRight01Icon, 2);
export const ChevronUp = createHugeIcon(ArrowUp01Icon, 2);
export const ClipboardPaste = createHugeIcon(ClipboardIcon);
export const Clock = createHugeIcon(Clock01Icon);
export const Cloud = createHugeIcon(CloudIcon);
export const CloudFog = createHugeIcon(CloudFogIcon);
export const CloudLightning = createHugeIcon(CloudLightningIcon);
export const CloudRain = createHugeIcon(RainIcon);
export const CloudSun = createHugeIcon(SunCloud02Icon);
export const Coins = createHugeIcon(Coins01Icon);
export const Compass = createHugeIcon(Compass01Icon);
export const Cookie = createHugeIcon(CookieIcon);
export const Copyright = createHugeIcon(CopyrightIcon);
export const CricketBat = createHugeIcon(CricketBatIcon);
export const Crown = createHugeIcon(CrownIcon);
export const CustomerSupport = createHugeIcon(CustomerSupportIcon);
export const ExternalLink = createHugeIcon(LinkSquare02Icon);
export const Eye = createHugeIcon(ViewIcon);
export const EyeOff = createHugeIcon(ViewOffIcon);
export const FileCheck2 = createHugeIcon(FileValidationIcon);
export const FileText = createHugeIcon(File02Icon);
export const Flag = createHugeIcon(Flag02Icon);
export const Flame = createHugeIcon(FireIcon);
export const Flash = createHugeIcon(FlashIcon);
export const Globe = createHugeIcon(Globe02Icon);
export const HeartCrack = createHugeIcon(Sad01Icon);
export const History = createHugeIcon(Clock04Icon);
export const Home = createHugeIcon(Home01Icon);
export const Image = createHugeIcon(Image01Icon);
export const ImageIcon = createHugeIcon(Image01Icon);
export const Info = createHugeIcon(InformationCircleIcon);
export const KeyRound = createHugeIcon(Key01Icon);
export const LayoutDashboard = createHugeIcon(DashboardSquare01Icon);
export const LayoutGrid = createHugeIcon(GridViewIcon);
export const Link = createHugeIcon(Link01Icon);
export const List = createHugeIcon(Menu02Icon);
export const Loader2 = createHugeIcon(Loading03Icon, 2);
export const Lock = createHugeIcon(LockIcon);
export const LogOut = createHugeIcon(Logout01Icon);
export const Mail = createHugeIcon(Mail01Icon);
export const MapPin = createHugeIcon(Location01Icon);
export const Megaphone = createHugeIcon(Megaphone01Icon);
export const Menu = createHugeIcon(Menu01Icon, 2);
export const Monitor = createHugeIcon(ComputerIcon);
export const Newspaper = createHugeIcon(News01Icon);
export const Pencil = createHugeIcon(PencilEdit02Icon);
export const PhoneCall = createHugeIcon(CallIcon);
export const Play = createHugeIcon(PlayIcon);
export const Plus = createHugeIcon(Add01Icon, 2);
export const Radio = createHugeIcon(LiveStreaming02Icon);
export const Ranking = createHugeIcon(RankingIcon);
export const RefreshCw = createHugeIcon(RefreshIcon);
export const RotateCcw = createHugeIcon(RotateLeft01Icon);
export const Save = createHugeIcon(FloppyDiskIcon);
export const Scale = createHugeIcon(JusticeScale01Icon);
export const Search = createHugeIcon(Search01Icon, 2);
export const Send = createHugeIcon(SentIcon);
export const Settings = createHugeIcon(Settings02Icon);
export const Share2 = createHugeIcon(Share08Icon);
export const Shield = createHugeIcon(Shield01Icon);
export const ShieldAlert = createHugeIcon(ShieldEnergyIcon);
export const ShieldCheck = createHugeIcon(SecurityCheckIcon);
export const SlidersHorizontal = createHugeIcon(SlidersHorizontalIcon);
export const Smartphone = createHugeIcon(SmartPhone01Icon);
export const Sparkles = createHugeIcon(SparklesIcon);
export const Sun = createHugeIcon(Sun03Icon);
export const Target = createHugeIcon(Target02Icon);
export const Trash2 = createHugeIcon(Delete02Icon);
export const TrendingUp = createHugeIcon(ChartIncreaseIcon);
export const Trophy = createHugeIcon(ChampionIcon);
export const UploadCloud = createHugeIcon(CloudUploadIcon);
export const User = createHugeIcon(UserIcon);
export const Users = createHugeIcon(UserGroupIcon);
export const Video = createHugeIcon(Video01Icon);
export const X = createHugeIcon(Cancel01Icon, 2);
