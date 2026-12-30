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

  @Get()
  get(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.get(request, response);
  }

  @Post('items')
  add(
    @Body({ schema: AddCartItemBody }) body: AddCartItemBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.add(request, response, body);
  }

  /** "Buy now": this product only. The rest stays in the cart, unselected. */
  @Post('buy-now')
  buyNow(
    @Body({ schema: AddCartItemBody }) body: AddCartItemBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.buyNow(request, response, body);
  }

  @Put('selection')
  select(
    @Body({ schema: SelectCartItemsBody }) body: SelectCartItemsBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.select(request, response, body);
  }

  @Patch('items/:id')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchCartItemBody }) body: PatchCartItemBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.patch(request, response, id, body);
  }

  @Delete('items/:id')
  remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.remove(request, response, id);
  }

  @Delete()
  clear(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.carts.clear(request, response);
  }
}
