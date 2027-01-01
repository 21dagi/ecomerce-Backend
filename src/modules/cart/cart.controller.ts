import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import { CartService } from './cart.service.js';
import { AddCartItemBody } from './dto/add-cart-item.body.js';
import { PatchCartItemBody } from './dto/patch-cart-item.body.js';
import { SelectCartItemsBody } from './dto/select-cart-items.body.js';
import { UuidParam } from './dto/uuid.param.js';

/** Signed-in shopper carts. Price and stock are always live. */
@Controller('cart')
@CustomerAuth()
export class CartController {
  constructor(private readonly carts: CartService) {}

  /**
   * Read the cart.
   *
   * Prices and stock are today's. Lines that are sold out or held by someone
   * else are in `unavailable`. The subtotal counts only ticked lines.
   */
  @Get()
  get(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.get(request, response);
  }

  /**
   * Add a product.
   *
   * Ticks the line. Adding a product that is already there raises its
   * quantity.
   */
  @Post('items')
  add(
    @Body({ schema: AddCartItemBody }) body: AddCartItemBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.add(request, response, body);
  }

  /**
   * Tick or untick lines.
   *
   * Only ticked lines go to checkout. Without `itemIds`: the whole cart.
   * Unticking frees units that checkout was holding.
   */
  @Put('selection')
  select(
    @Body({ schema: SelectCartItemsBody }) body: SelectCartItemsBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.select(request, response, body);
  }

  /**
   * Change a quantity.
   *
   * 0 removes the line.
   */
  @Patch('items/:id')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchCartItemBody }) body: PatchCartItemBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.patch(request, response, id, body);
  }

  /** Remove a line. */
  @Delete('items/:id')
  remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.remove(request, response, id);
  }

  /** Empty the cart. */
  @Delete()
  clear(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.clear(request, response);
  }
}
