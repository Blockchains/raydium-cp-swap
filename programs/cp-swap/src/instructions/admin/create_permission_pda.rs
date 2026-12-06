use crate::error::ErrorCode;
use crate::states::*;
use anchor_lang::prelude::*;
use std::ops::DerefMut;

pub mod create_permission_pda_owner {
    use super::{pubkey, Pubkey};
    #[cfg(all(feature = "devnet", not(feature = "solcollege-devnet")))]
    pub const ID: Pubkey = pubkey!("DRayJkSKsijbcEqdooK4uUGcT6gjbEuwUh7V6Nmqct7M");
    #[cfg(not(any(feature = "devnet", feature = "solcollege-devnet")))]
    pub const ID: Pubkey = pubkey!("RayqjDRsNEFuPcDE4JpEScwJvwusmHYuNZ3MgET4D7U");
    #[cfg(feature = "solcollege-devnet")]
    pub const ID: Pubkey = pubkey!("BP1uwSaTHXvgN8sPQJgaor6iBoT3KYjnZNnkvJr71zDv");
}

#[derive(Accounts)]
pub struct CreatePermissionPda<'info> {
    #[account(
        mut,
        constraint = (owner.key() == crate::admin::ID || owner.key() == crate::create_permission_pda_owner::ID) @ ErrorCode::InvalidOwner
    )]
    pub owner: Signer<'info>,

    /// CHECK: permission account authority
    pub permission_authority: UncheckedAccount<'info>,

    /// Initialize config state account to store protocol owner address and fee rates.
    #[account(
        init,
        seeds = [
            PERMISSION_SEED.as_bytes(),
            permission_authority.key().as_ref()
        ],
        bump,
        payer = owner,
        space = Permission::LEN
    )]
    pub permission: Account<'info, Permission>,

    pub system_program: Program<'info, System>,
}

pub fn create_permission_pda(ctx: Context<CreatePermissionPda>) -> Result<()> {
    let permission = ctx.accounts.permission.deref_mut();
    permission.authority = ctx.accounts.permission_authority.key();
    Ok(())
}
