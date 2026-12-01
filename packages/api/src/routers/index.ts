import { protectedProcedure, publicProcedure, router } from '../index'
import { accountRouter } from './account'
import { achievementsRouter } from './achievements'
import { adminBarsRouter } from './admin-bars'
import { adminEventsRouter } from './admin-events'
import { adminReviewRouter } from './admin-review'
import { adminUsersRouter } from './admin-users'
import { aiRouter } from './ai'
import { appConfigRouter } from './app-config'
import { appWaitlistRouter } from './app-waitlist'
import { areaAlertsRouter } from './area-alerts'
import { attendanceRouter } from './attendance'
import { barReservationsRouter } from './bar-reservations'
import { bastidoresRouter } from './bastidores'
import { commercialAnalyticsRouter } from './commercial-analytics'
import { feedbackRouter } from './feedback'
import { friendsRouter } from './friends'
import { grimorioRouter } from './grimorio'
import { houdiniRouter } from './houdini'
import { houdiniCrmRouter } from './houdini-crm'
import { houdiniCrmAgendaRouter } from './houdini-crm-agenda'
import { houdiniCrmBillingRouter } from './houdini-crm-billing'
import { houdiniCrmPanelRouter } from './houdini-crm-panel'
import { houdiniCrmTasksRouter } from './houdini-crm-tasks'
import { onboardingRouter } from './onboarding'
import { postGameRouter } from './post-game'
import { pubRouter } from './pub'
import { pubsRouter } from './pubs'
import { pushRouter } from './push'
import { rankingRouter } from './ranking'
import { ratingsRouter } from './ratings'
import { recommendationsRouter } from './recommendations'
import { reservationValidationRouter } from './reservation-validation'
import { shareRouter } from './share'

export const appRouter = router({
  healthCheck: publicProcedure.query(() => {
    return 'OK'
  }),
  privateData: protectedProcedure.query(({ ctx }) => {
    return {
      message: 'This is private',
      user: ctx.session.user
    }
  }),
  achievements: achievementsRouter,
  account: accountRouter,
  adminBars: adminBarsRouter,
  ai: aiRouter,
  adminEvents: adminEventsRouter,
  adminReview: adminReviewRouter,
  adminUsers: adminUsersRouter,
  appConfig: appConfigRouter,
  appWaitlist: appWaitlistRouter,
  areaAlerts: areaAlertsRouter,
  bastidores: bastidoresRouter,
  onboarding: onboardingRouter,
  pub: pubRouter,
  pubs: pubsRouter,
  push: pushRouter,
  recommendations: recommendationsRouter,
  commercialAnalytics: commercialAnalyticsRouter,
  ratings: ratingsRouter,
  postGame: postGameRouter,
  reservationValidation: reservationValidationRouter,
  barReservations: barReservationsRouter,
  attendance: attendanceRouter,
  friends: friendsRouter,
  ranking: rankingRouter,
  share: shareRouter,
  feedback: feedbackRouter,
  grimorio: grimorioRouter,
  houdini: houdiniRouter,
  houdiniCrm: houdiniCrmRouter,
  houdiniCrmTasks: houdiniCrmTasksRouter,
  houdiniCrmAgenda: houdiniCrmAgendaRouter,
  houdiniCrmPanel: houdiniCrmPanelRouter,
  houdiniCrmBilling: houdiniCrmBillingRouter
})
export type AppRouter = typeof appRouter
