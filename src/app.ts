import cors from 'cors';
import express, {
  type Express,
  type Request,
  type Response,
  Router,
} from 'express';
import type { EntraConfig } from './config/entra_config';
import { BasketController } from './controllers/basketController';
import type { PrismaClient } from './generated/prisma/client';
import { log } from './logger';
import { createAuthorization } from './middleware/authorization_middleware';
import { ErrorHandler } from './middleware/error_handler_middleware';
import { createLoginRateLimit } from './middleware/login_rate_limit';
import { noStore } from './middleware/no_store';
import { requestLogger } from './middleware/request_logger';
import { staffRoles } from './models/login_model';
import { BasketRepository } from './repo/basket_repository';
import { createOrderRepository } from './repo/order_repository';
import { createWheelRepository } from './repo/wheel_repository';
import { createAdminOrderRouter } from './routes/admin_order_routes';
import { createAdminProductRouter } from './routes/admin_product_routes';
import { createAdminReportRouter } from './routes/admin_report_routes';
import { createBasketRouter } from './routes/basketRouter';
import { createCatalogRouter } from './routes/catalog_routes';
import { createInventoryRouter } from './routes/inventory_routes';
import {
  createOrderRouter,
  createStripeWebhookRouter,
} from './routes/order_routes';
import { createProfileRouter } from './routes/profile_routes';
import {
  createAdminSupportTicketRouter,
  createSupportTicketRouter,
} from './routes/support_ticket_routes';
import { createWheelRouter } from './routes/wheel_routes';
import {
  changeAdminPassword,
  getAdminProfile,
  updateAdminProfile,
  validatePasswordChange,
  validateProfileUpdate,
} from './service/admin_service';
import { BasketService } from './service/basketService';
import {
  getCustomer,
  listCustomers,
  resetCustomerPassword,
  updateCustomer,
  validateCustomerPasswordReset,
  validateCustomerQuery,
  validateCustomerUpdate,
} from './service/customer_service';
import { createEntraLogin } from './service/entra_login_service';
import { authenticateUser } from './service/login_service';
import {
  createOrderService,
  type PaymentsConfig,
} from './service/order_service';
import {
  registerUser,
  validateRegistration,
} from './service/registration_service';
import { createWheelService } from './service/wheel_service';

export interface AppServices {
  basketService: BasketService;
}

export function createServices(database: PrismaClient): AppServices {
  return {
    basketService: new BasketService(new BasketRepository(database)),
  };
}

export function createApp(
  database: PrismaClient,
  frontendOrigin: string,
  jwtSecret: string,
  services: AppServices = createServices(database),
  options: {
    enableTestErrors?: boolean;
    trustProxy?: boolean;
    staffEntra?: EntraConfig;
    /** Enables card payments through Stripe Checkout. */
    payments?: PaymentsConfig;
  } = {},
): Express {
  const entraLogin = options.staffEntra
    ? createEntraLogin(database, options.staffEntra)
    : undefined;
  const {
    issueToken,
    requireAdmin,
    requireStaff,
    requireTicketUser,
    requireAuthenticatedUser,
    requireAnyStaff,
    requireInventory,
    requireUser,
    requireCustomer,
  } = createAuthorization(database, jwtSecret, {
    ...(options.staffEntra
      ? { staffEntraTenantId: options.staffEntra.tenantId }
      : {}),
  });
  const app = express();
  app.disable('x-powered-by');
  if (options.trustProxy) {
    app.set('trust proxy', 1);
  }
  app.use(requestLogger);
  app.use(cors({ origin: frontendOrigin }));

  // Product images need a larger body than the 16kb default. Mounting this
  // before the global parser keeps the limit scoped to this route, and the
  // admin check runs first so anonymous callers cannot send large bodies.
  app.use(
    '/api/admin/products',
    noStore,
    requireAdmin,
    express.json({ limit: '1.5mb' }),
    createAdminProductRouter(database),
  );

  const orderService = createOrderService(
    createOrderRepository(database),
    options.payments,
  );
  app.use(
    '/api/payments/stripe/webhook',
    noStore,
    createStripeWebhookRouter(orderService),
  );

  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', uptime: process.uptime() });
  });

  // Deliberate 500 for checking dashboards and the 5xx alert. Dev only.
  if (options.enableTestErrors) {
    app.get('/api/test-error', () => {
      throw new Error('Deliberate test error');
    });
  }

  app.use('/api', createCatalogRouter(database));
  app.use(
    '/api/profile',
    createProfileRouter(database, requireAuthenticatedUser),
  );

  const wheelService = createWheelService(createWheelRepository(database));
  app.use('/api/wheel', createWheelRouter(wheelService, requireCustomer));

  app.use(
    '/api',
    createOrderRouter(orderService, requireUser, requireCustomer),
  );

  app.use(
    '/api/support/tickets',
    requireTicketUser,
    createSupportTicketRouter(database),
  );

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    if (!req.is('application/json')) {
      res
        .status(415)
        .json({ message: 'Content-Type must be application/json.' });
      return;
    }
    const registration = validateRegistration(req.body);
    const user = await registerUser(database, registration);
    log('info', 'user_registered', {
      event: 'user_registered',
      correlationId: res.locals.correlationId,
    });
    res.status(201).json({ user });
  });

  app.post(
    '/api/auth/login',
    createLoginRateLimit(jwtSecret),
    noStore,
    async (req: Request, res: Response) => {
      if (!req.is('application/json')) {
        res
          .status(415)
          .json({ message: 'Content-Type must be application/json.' });
        return;
      }
      const user = await authenticateUser(database, req.body);
      if (
        !user ||
        (entraLogin && staffRoles.some((role) => role === user.role))
      ) {
        log('info', 'user_login', {
          event: 'user_login',
          success: false,
          correlationId: res.locals.correlationId,
        });
        res.status(401).json({ message: 'Incorrect email or password.' });
        return;
      }
      const token = await issueToken(user.userId);
      log('info', 'user_login', {
        event: 'user_login',
        success: true,
        correlationId: res.locals.correlationId,
      });
      res.json({ ...user, token });
    },
  );

  if (entraLogin) {
    app.post(
      '/api/auth/entra',
      createLoginRateLimit(jwtSecret),
      noStore,
      async (req: Request, res: Response) => {
        const body: unknown = req.body;
        if (
          !req.is('application/json') ||
          typeof body !== 'object' ||
          body === null ||
          !('idToken' in body)
        ) {
          res
            .status(400)
            .json({ message: 'A Microsoft identity token is required.' });
          return;
        }
        const result = await entraLogin(body.idToken);
        if (!result) {
          log('info', 'user_login', {
            event: 'user_login',
            success: false,
            method: 'entra',
            correlationId: res.locals.correlationId,
          });
          res
            .status(401)
            .json({ message: 'Microsoft sign-in was not authorized.' });
          return;
        }
        const { user, identityId } = result;
        const token = await issueToken(user.id, identityId);
        log('info', 'user_login', {
          event: 'user_login',
          success: true,
          method: 'entra',
          correlationId: res.locals.correlationId,
        });
        res.json({
          userId: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          token,
        });
      },
    );
  }

  const customers = Router();
  customers.get('/', async (req: Request, res: Response) => {
    const query = validateCustomerQuery(req.query);
    res.json(await listCustomers(database, query));
  });

  customers.get('/:id', async (req: Request, res: Response) => {
    res.json({ customer: await getCustomer(database, String(req.params.id)) });
  });

  customers.put('/:id', requireAdmin, async (req: Request, res: Response) => {
    if (!req.is('application/json')) {
      res
        .status(415)
        .json({ message: 'Content-Type must be application/json.' });
      return;
    }
    const customer = validateCustomerUpdate(req.body);
    res.json({
      customer: await updateCustomer(database, String(req.params.id), customer),
    });
  });

  customers.put(
    '/:id/password',
    requireAdmin,
    async (req: Request, res: Response) => {
      if (!req.is('application/json')) {
        res
          .status(415)
          .json({ message: 'Content-Type must be application/json.' });
        return;
      }
      const change = validateCustomerPasswordReset(req.body);
      await resetCustomerPassword(database, String(req.params.id), change);
      res.json({ message: 'Password reset successfully.' });
    },
  );

  // Staff-accessible admin routes are listed explicitly; anything else under
  // /api/admin falls through to the ADMIN-only guard below.
  app.get(
    '/api/admin/profile',
    requireAnyStaff,
    async (_req: Request, res: Response) => {
      res.json(await getAdminProfile(database, res.locals.userId));
    },
  );

  app.put(
    '/api/admin/profile',
    requireAnyStaff,
    async (req: Request, res: Response) => {
      if (!req.is('application/json')) {
        res
          .status(415)
          .json({ message: 'Content-Type must be application/json.' });
        return;
      }
      const profile = validateProfileUpdate(req.body);
      res.json(await updateAdminProfile(database, res.locals.userId, profile));
    },
  );

  app.put(
    '/api/admin/change-password',
    requireAnyStaff,
    async (req: Request, res: Response) => {
      if (!req.is('application/json')) {
        res
          .status(415)
          .json({ message: 'Content-Type must be application/json.' });
        return;
      }
      const change = validatePasswordChange(req.body);
      await changeAdminPassword(database, res.locals.userId, change);
      res.json({ message: 'Password updated successfully.' });
    },
  );

  app.use(
    '/api/admin/support/tickets',
    requireStaff,
    createAdminSupportTicketRouter(database),
  );

  app.use(
    '/api/admin/inventory',
    requireInventory,
    createInventoryRouter(database),
  );

  app.use('/api/admin/customers', requireStaff, customers);
  app.use('/api/customers', requireStaff, customers);

  // Orders are readable by customer service; these mounts must stay above the
  // blanket ADMIN guard below. Reports are ADMIN only.
  app.use(
    '/api/admin/orders',
    noStore,
    requireStaff,
    createAdminOrderRouter(database),
  );
  app.use(
    '/api/admin/reports',
    noStore,
    requireAdmin,
    createAdminReportRouter(database),
  );

  app.use('/api/admin', requireAdmin);

  app.use(
    '/api/baskets',
    createBasketRouter(new BasketController(services.basketService)),
  );

  const errorHandler = new ErrorHandler();
  app.use(errorHandler.handle);

  return app;
}
