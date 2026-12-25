import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { CustomerAuthController } from './customer-auth.controller.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { CustomerRepository } from './customer.repository.js';
import { GoogleIdTokenVerifier } from './google-id-token.verifier.js';

/** Customer authentication: register, password and Google sign-in, logout, me. */
@Module({
  imports: [IdentityModule, CartModule],
  controllers: [CustomerAuthController],
  providers: [CustomerAuthService, CustomerRepository, GoogleIdTokenVerifier],
})
export class AuthModule {}
