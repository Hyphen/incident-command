import { seedDemo } from "../demo";
import { ActivityService } from "./activity";
import { AgentService } from "./agents";
import { AlertIngestService } from "./alert-ingest";
import { AlertIntegrationService } from "./alert-integrations";
import { AlertSourceService } from "./alert-sources";
import { AlertService } from "./alerts";
import { ServiceCatalog } from "./catalog";
import type { ServiceContext } from "./context";
import { DevelopmentService } from "./development";
import { DraftService } from "./drafts";
import { IncidentService } from "./incidents";
import { MemberService } from "./members";
import { NotificationJobService } from "./notification-jobs";
import { NotificationQueueService } from "./notification-queue";
import { NotificationSettingsService } from "./notification-settings";
import { OAuthService } from "./oauth";
import { RegionService } from "./regions";
import { SessionService } from "./sessions";
import { SettingsService } from "./settings";
import { StatusService } from "./status";
import { SubscriberService } from "./subscribers";
import { TwoFactorService } from "./two-factor";
import { WebhookService } from "./webhooks";

export interface Services {
	settings: SettingsService;
	notificationSettings: NotificationSettingsService;
	notificationQueue: NotificationQueueService;
	notificationJobs: NotificationJobService;
	catalog: ServiceCatalog;
	regions: RegionService;
	incidents: IncidentService;
	drafts: DraftService;
	status: StatusService;
	members: MemberService;
	sessions: SessionService;
	agents: AgentService;
	activity: ActivityService;
	oauth: OAuthService;
	subscribers: SubscriberService;
	twoFactor: TwoFactorService;
	development: DevelopmentService;
	webhooks: WebhookService;
	alertIntegrations: AlertIntegrationService;
	alertSources: AlertSourceService;
	alerts: AlertService;
	alertIngest: AlertIngestService;
	/** Idempotent first-boot tasks, such as seeding demo data. */
	bootstrap(): Promise<void>;
}

export function createServices(ctx: ServiceContext): Services {
	const settings = new SettingsService(ctx);
	const notificationSettings = new NotificationSettingsService(ctx);
	const notificationQueue = new NotificationQueueService(ctx);
	const regions = new RegionService(ctx);
	const subscribers = new SubscriberService(
		ctx,
		settings,
		notificationSettings,
	);
	const webhooks = new WebhookService(ctx, notificationSettings);
	const catalog = new ServiceCatalog(ctx, subscribers, webhooks);
	const notificationJobs = new NotificationJobService(
		ctx,
		settings,
		notificationSettings,
		catalog,
		notificationQueue,
	);
	notificationQueue.attach(notificationJobs);
	const incidents = new IncidentService(
		ctx,
		catalog,
		subscribers,
		settings,
		notificationSettings,
		regions,
		notificationJobs,
		webhooks,
	);
	const activity = new ActivityService(ctx);
	const agents = new AgentService(ctx, activity);
	const drafts = new DraftService(ctx, incidents, activity);
	const status = new StatusService(ctx, settings, catalog, incidents, regions);
	const sessions = new SessionService(ctx);
	const oauth = new OAuthService(ctx, agents, activity);
	const members = new MemberService(ctx, sessions, oauth);
	const twoFactor = new TwoFactorService(ctx, sessions);
	const development = new DevelopmentService(ctx);
	const alertIntegrations = new AlertIntegrationService(ctx);
	const alertSources = new AlertSourceService(ctx, catalog, regions);
	const alerts = new AlertService(
		ctx,
		alertSources,
		incidents,
		drafts,
		webhooks,
	);
	const alertIngest = new AlertIngestService(
		ctx,
		alertIntegrations,
		alertSources,
		alerts,
	);

	return {
		settings,
		notificationSettings,
		notificationQueue,
		notificationJobs,
		catalog,
		regions,
		incidents,
		drafts,
		status,
		members,
		sessions,
		agents,
		activity,
		oauth,
		subscribers,
		twoFactor,
		development,
		webhooks,
		alertIntegrations,
		alertSources,
		alerts,
		alertIngest,
		async bootstrap() {
			await agents.migrate();
			if (ctx.config.seedDemo && (await ctx.store.count("services")) === 0) {
				await seedDemo(ctx);
			}
			await settings.warm();
			await notificationQueue.bootstrap();
			await notificationJobs.recover();
			void webhooks.sweep();
		},
	};
}

export type { ServiceContext } from "./context";
